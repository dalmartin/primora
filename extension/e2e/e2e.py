"""Headless end-to-end test of the built extension against the real Supabase project.

Build first (`npm run build:firefox` / `npm run build` in extension/), then from the repo root:
    uv run --no-project --with selenium --with python-dotenv --with requests \
        python extension/e2e/e2e.py . firefox        # or: chrome
Needs SUPABASE_SERVICE_ROLE_KEY in the root .env: it creates a throwaway confirmed user and
deletes it (rows cascade) at the end. Firefox uses /Applications/Firefox.app; Chrome uses
Chrome for Testing, which Selenium downloads (branded Chrome ignores --load-extension).
Screenshots land in extension/e2e/shots-<browser>/ (gitignored).
"""
import json, pathlib, secrets, sys, time, traceback, uuid
import requests
from dotenv import dotenv_values
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait, Select

ROOT = pathlib.Path(sys.argv[1]).resolve()
BROWSER = sys.argv[2] if len(sys.argv) > 2 else "firefox"
OUT = pathlib.Path(__file__).parent / f"shots-{BROWSER}"
OUT.mkdir(exist_ok=True)

root_env = dotenv_values(ROOT / ".env")
ext_env = dotenv_values(ROOT / "extension/.env.local")
URL = ext_env["WXT_SUPABASE_URL"].rstrip("/")
SERVICE = root_env["SUPABASE_SERVICE_ROLE_KEY"]
ADMIN = {"apikey": SERVICE, "Authorization": f"Bearer {SERVICE}"}

GH_CONFIRM = "https://job-boards.greenhouse.io/anthropic/jobs/4461450008/confirmation"
GH_EMBED = "https://job-boards.greenhouse.io/embed/job_app/confirmation?for=anthropic&token=4461450008"
GECKO_ID = "primora@primora.app"
EXT_UUID = str(uuid.uuid4())

results: list[tuple[str, bool, str]] = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail else ""), flush=True)


def rows(user_id):
    r = requests.get(f"{URL}/rest/v1/job_applications", headers=ADMIN,
                     params={"user_id": f"eq.{user_id}", "select": "company,role,status,source,posting_key,url,resume_id,furthest_stage"})
    r.raise_for_status()
    return r.json()


def wait_for(fn, timeout=15, step=0.5):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
            if last:
                return last
        except Exception as e:  # noqa: BLE001
            last = e
        time.sleep(step)
    return last if last else None


def make_driver():
    if BROWSER == "firefox":
        opts = webdriver.FirefoxOptions()
        opts.add_argument("-headless")
        opts.binary_location = "/Applications/Firefox.app/Contents/MacOS/firefox"
        # Fixed moz-extension:// UUID so we can open the popup page directly.
        opts.set_preference("extensions.webextensions.uuids", json.dumps({GECKO_ID: EXT_UUID}))
        from selenium.webdriver.firefox.service import Service
        d = webdriver.Firefox(options=opts, service=Service(service_args=["--allow-system-access"]))
        d.install_addon(str(ROOT / "extension/.output/firefox-mv3"), temporary=True)
        return d, f"moz-extension://{EXT_UUID}"
    opts = webdriver.ChromeOptions()
    opts.add_argument("--headless=new")
    opts.browser_version = "stable"  # Chrome for Testing; branded Chrome ignores --load-extension
    opts.add_argument(f"--load-extension={ROOT / 'extension/.output/chrome-mv3'}")
    opts.add_argument("--enable-unsafe-extension-debugging")
    d = webdriver.Chrome(options=opts)
    # Find the extension id from its service worker target.
    d.get("chrome://extensions")
    ext_id = None
    for _ in range(20):
        targets = d.execute_cdp_cmd("Target.getTargets", {})["targetInfos"]
        sw = [t for t in targets if t["type"] == "service_worker" and t["url"].startswith("chrome-extension://")]
        if sw:
            ext_id = sw[0]["url"].split("/")[2]
            break
        time.sleep(0.5)
    if not ext_id:
        raise RuntimeError("extension service worker not found")
    return d, f"chrome-extension://{ext_id}"


def toast_present(d):
    return d.execute_script("return !!document.querySelector('[data-primora-toast]')")


MAIN = {}


def open_popup(d, base):
    """Popup page in its own fresh tab (Marionette refuses web page -> moz-extension:// navigations)."""
    close_popup(d)
    MAIN.setdefault("handle", d.current_window_handle)
    d.switch_to.new_window("tab")
    url = f"{base}/popup.html"
    if BROWSER == "firefox":
        # Load it from the browser chrome with the system principal.
        with d.context(d.CONTEXT_CHROME):
            d.execute_script(
                "Services.wm.getMostRecentWindow('navigator:browser').gBrowser.selectedBrowser"
                ".fixupAndLoadURIString(arguments[0], {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});",
                url)
        WebDriverWait(d, 10).until(lambda x: x.current_url.startswith(base))
    else:
        d.get(url)


def close_popup(d):
    if "handle" in MAIN and d.current_window_handle != MAIN["handle"]:
        d.close()
        d.switch_to.window(MAIN["handle"])


def popup_eval(d, base, js):
    """Run async JS in an extension page (has the `browser`/`chrome` API)."""
    open_popup(d, base)
    WebDriverWait(d, 10).until(lambda x: x.execute_script("return document.readyState") == "complete")
    out = d.execute_async_script(
        "const done = arguments[arguments.length-1];"
        "const api = globalThis.browser ?? globalThis.chrome;"
        f"(async () => {{ {js} }})().then(done, e => done('ERR ' + e));"
    )
    close_popup(d)
    return out


def stage(d, host, path, html):
    """Stand-in page on a real watched host: load a static file there (no SPA to fight),
    move to `path` with pushState, and swap in our own markup."""
    d.get(f"https://{host}/robots.txt")
    d.execute_script("history.pushState({}, '', arguments[0]); document.body.innerHTML = arguments[1];", path, html)


def set_body(d, html):
    d.execute_script("document.body.innerHTML = arguments[0];", html)


def clear_rows(user_id):
    requests.delete(f"{URL}/rest/v1/job_applications", headers=ADMIN, params={"user_id": f"eq.{user_id}"}).raise_for_status()


def row_with(user_id, key):
    return next((r for r in rows(user_id) if r["posting_key"] == key), None)


def patch_row(user_id, key, body):
    """Update one application as admin; triggers still run. Returns the row after the update."""
    r = requests.patch(f"{URL}/rest/v1/job_applications", headers={**ADMIN, "Prefer": "return=representation"},
                       params={"user_id": f"eq.{user_id}", "posting_key": f"eq.{key}"}, json=body)
    r.raise_for_status()
    return r.json()[0]


def stage_checks(user_id, key):
    """furthest_stage: rises with the status, survives rejected/ghosted, drops on a correction."""
    steps = [("oa", "oa"), ("rejected", "oa"), ("interview", "interview"), ("ghosted", "interview"),
             ("applied", "applied"), ("offer", "offer"), ("applied", "applied")]
    got = [(st, patch_row(user_id, key, {"status": st})["furthest_stage"]) for st, _ in steps]
    check("hits: furthest stage follows the rules", got == steps, str(got))
    forged = patch_row(user_id, key, {"furthest_stage": "offer"})["furthest_stage"]
    check("hits: furthest stage can't be set directly", forged == "applied", forged)


FORM = ("<form onsubmit='return false'><input name=a><input name=b type=email><textarea name=c></textarea>"
        "<button type=submit>Submit Application</button></form>")


def site_checks(d, user_id):
    """The newer watchers (2026-12-03), each on its real domain with stand-in markup."""
    ashby_id = "34413f8d-26bf-4bbc-8ade-eb309a0e2245"

    # Ashby, validation error: submit clicked, form stays -> nothing logged.
    stage(d, "jobs.ashbyhq.com", f"/ramp/{ashby_id}/application", FORM)
    d.find_element(By.XPATH, "//button[normalize-space()='Submit Application']").click()
    time.sleep(6)
    check("ashby: failed submit (form still there) logs nothing", not rows(user_id), json.dumps(rows(user_id))[:160])

    # Ashby, custom thank-you text: the form vanishing counts.
    stage(d, "jobs.ashbyhq.com", f"/ramp/{ashby_id}/application", FORM)
    d.find_element(By.XPATH, "//button[normalize-space()='Submit Application']").click()
    set_body(d, "<h2>Cheers! The Ramp team has it from here.</h2>")
    got = wait_for(lambda: row_with(user_id, f"ashby:ramp:{ashby_id}"), timeout=15)
    check("ashby: custom thank-you text (form gone) logs", got, json.dumps(got)[:200])

    # Workday: only the final "Submit" arms; the slug gives the role.
    clear_rows(user_id)
    path = "/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Engineering-Intern_JR1999999/apply/applyManually"
    stage(d, "nvidia.wd5.myworkdayjobs.com", path, "<button>Save and Continue</button>")
    d.find_element(By.XPATH, "//button").click()
    set_body(d, "<p>Application submitted</p>")
    time.sleep(4)
    check("workday: 'Save and Continue' doesn't arm", not rows(user_id))
    set_body(d, "<h2>Review</h2><button data-automation-id='pageFooterNextButton'>Submit</button>")
    d.find_element(By.XPATH, "//button").click()
    set_body(d, "<h2>Application Submitted</h2><p>Congratulations, your application has been submitted.</p>")
    got = wait_for(lambda: row_with(user_id, "workday:nvidia:jr1999999"), timeout=15)
    check("workday: submit logs with role from the URL",
          got and got["role"] == "Software Engineering Intern" and got["company"] == "Nvidia", json.dumps(got)[:200])
    check("workday: source saved as workday", got and got["source"] == "workday",
          f"source={got and got['source']!r} (manual = DB migration 20261203 not applied)")

    # Eightfold: role read from the page heading at submit time.
    stage(d, "paypal.eightfold.ai", "/careers?pid=274904646432&domain=paypal.com",
          "<h1>Data Science Intern</h1>" + FORM.replace("Submit Application", "Submit"))
    d.execute_script("document.title = 'Careers at PayPal'")
    d.find_element(By.XPATH, "//button[normalize-space()='Submit']").click()
    set_body(d, "<p>Thank you for applying!</p>")
    got = wait_for(lambda: row_with(user_id, "eightfold:paypal:274904646432"), timeout=15)
    check("eightfold: submit logs with role and company",
          got and got["role"] == "Data Science Intern" and got["company"] == "PayPal", json.dumps(got)[:200])

    # Glassdoor Easy Apply -> Indeed Apply post-apply page, in another tab's worth of navigation.
    stage(d, "www.glassdoor.com", "/job-listing/marketing-intern?jl=1009876543",
          "<h1 id='jd-job-title-1009876543'>Marketing Intern</h1><div data-test='employer-name'>Acme Corp 4.2 ★</div>"
          "<button>Easy Apply</button>")
    d.find_element(By.XPATH, "//button[normalize-space()='Easy Apply']").click()
    time.sleep(1)
    stage(d, "smartapply.indeed.com", "/beta/indeedapply/form/post-apply", "<h1>Your application has been submitted!</h1>")
    got = wait_for(lambda: row_with(user_id, "glassdoor:1009876543"), timeout=15)
    check("glassdoor easy apply: logged from Indeed Apply with the Glassdoor job",
          got and got["company"] == "Acme Corp" and got["role"] == "Marketing Intern", json.dumps(got)[:200])


def resumes(user_id):
    r = requests.get(f"{URL}/rest/v1/resumes", headers=ADMIN,
                     params={"user_id": f"eq.{user_id}", "select": "id,file_name,sha256,storage_path"})
    r.raise_for_status()
    return r.json()


def stored_files(user_id):
    r = requests.post(f"{URL}/storage/v1/object/list/resumes", headers=ADMIN,
                      json={"prefix": f"{user_id}/", "limit": 100})
    r.raise_for_status()
    return [o["name"] for o in r.json()]


def delete_files(user_id):
    names = stored_files(user_id)
    if names:
        requests.delete(f"{URL}/storage/v1/object/resumes", headers=ADMIN,
                        json={"prefixes": [f"{user_id}/{n}" for n in names]}).raise_for_status()


def fake_pdf(name, body):
    """A tiny PDF-looking file; content differs per call so hashes differ."""
    path = OUT / name
    path.write_bytes(b"%PDF-1.4\n% " + body.encode() + b"\n%%EOF\n")
    return str(path)


def toast_root(d):
    hosts = d.find_elements(By.CSS_SELECTOR, "[data-primora-toast]")
    return hosts[-1].shadow_root if hosts else None


def toast_text(d):
    root = toast_root(d)
    return root.find_element(By.CSS_SELECTOR, ".toast").text if root else ""


def resume_checks(d, user_id):
    """Resumes: captured on submit, stored once per distinct file, cover letters skipped, toast upload."""
    clear_rows(user_id)
    resume_a = fake_pdf("Jane Doe Resume.pdf", "resume A")
    cover = fake_pdf("Jane Doe Cover Letter.pdf", "cover letter")
    resume_b = fake_pdf("Jane Doe Resume v2.pdf", "resume B")

    # Greenhouse hosted: resume + cover letter picked, then the real redirect to the confirmation page.
    stage(d, "job-boards.greenhouse.io", "/anthropic/jobs/4461450008",
          "<form onsubmit='return false'>"
          "<div><label for=resume>Resume/CV</label><input type=file id=resume name=resume></div>"
          "<div><label for=cover_letter>Cover Letter</label><input type=file id=cover_letter name=cover_letter></div>"
          "<button type=submit>Submit application</button></form>")
    d.find_element(By.ID, "resume").send_keys(resume_a)
    d.find_element(By.ID, "cover_letter").send_keys(cover)  # picked last: must not replace the resume
    time.sleep(1.5)
    d.get(GH_CONFIRM)
    gh = wait_for(lambda: (r := row_with(user_id, "greenhouse:anthropic:4461450008")) and r["resume_id"] and r, timeout=20)
    saved = resumes(user_id)
    check("resume: captured on Greenhouse and linked across the redirect", gh, json.dumps(gh)[:200])
    check("resume: the resume was kept, not the cover letter",
          len(saved) == 1 and saved[0]["file_name"] == "Jane Doe Resume.pdf", json.dumps(saved)[:200])
    check("resume: file stored in the user's folder", len(stored_files(user_id)) == 1, str(stored_files(user_id)))
    check("toast: names the resume", wait_for(lambda: "Resume: Jane Doe Resume.pdf" in toast_text(d)), toast_text(d)[:120])

    # Ashby with the same file: same resume row, nothing new stored.
    stage(d, "jobs.ashbyhq.com", "/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245/application",
          "<form onsubmit='return false'><input name=n><input name=e type=email>"
          "<div><label>Resume</label><input type=file id=r></div><button type=submit>Submit Application</button></form>")
    d.find_element(By.ID, "r").send_keys(resume_a)
    time.sleep(1.5)
    d.find_element(By.XPATH, "//button[normalize-space()='Submit Application']").click()
    set_body(d, "<p>Your application was successfully submitted.</p>")
    ash = wait_for(lambda: (r := row_with(user_id, "ashby:ramp:34413f8d-26bf-4bbc-8ade-eb309a0e2245")) and r["resume_id"] and r, timeout=20)
    check("resume: same file on another application reuses the stored copy",
          ash and gh and ash["resume_id"] == gh["resume_id"] and len(resumes(user_id)) == 1 and len(stored_files(user_id)) == 1,
          f"resumes={len(resumes(user_id))} files={len(stored_files(user_id))}")

    # Workday with no upload: the toast stays up and offers "Add resume".
    path = "/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Hardware-Intern_JR2000001/apply/applyManually"
    stage(d, "nvidia.wd5.myworkdayjobs.com", path, "<h2>Review</h2><button>Submit</button>")
    d.find_element(By.XPATH, "//button").click()
    set_body(d, "<h2>Application Submitted</h2>")
    wait_for(lambda: row_with(user_id, "workday:nvidia:jr2000001"), timeout=15)
    check("toast: no resume -> offers 'Add resume'", wait_for(lambda: "Add resume" in toast_text(d)), toast_text(d)[:120])
    time.sleep(10)
    check("toast: stays up past 10 s without a resume", "Add resume" in toast_text(d))
    d.save_screenshot(str(OUT / "11-toast-add-resume.png"))
    toast_root(d).find_element(By.CSS_SELECTOR, "input[type=file]").send_keys(resume_b)
    check("toast: upload confirms", wait_for(lambda: "Resume saved: Jane Doe Resume v2.pdf" in toast_text(d)), toast_text(d)[:120])
    d.save_screenshot(str(OUT / "11-toast-saved.png"))
    wd = wait_for(lambda: (r := row_with(user_id, "workday:nvidia:jr2000001")) and r["resume_id"] and r)
    check("resume: toast upload links a new resume", wd and wd["resume_id"] != gh["resume_id"] and len(resumes(user_id)) == 2,
          json.dumps(wd)[:160])

    # One application left without a resume, for the dashboard's "Attach resume".
    stage(d, "paypal.eightfold.ai", "/careers?pid=274904646432", "<h1>Data Science Intern</h1><button>Submit</button>")
    d.execute_script("document.title = 'Careers at PayPal'")
    d.find_element(By.XPATH, "//button").click()
    set_body(d, "<p>Thank you for applying!</p>")
    wait_for(lambda: row_with(user_id, "eightfold:paypal:274904646432"), timeout=15)


def main():
    email = f"primora-test-{secrets.token_hex(4)}@example.com"
    password = secrets.token_urlsafe(16)
    r = requests.post(f"{URL}/auth/v1/admin/users", headers=ADMIN,
                      json={"email": email, "password": password, "email_confirm": True})
    r.raise_for_status()
    user_id = r.json()["id"]
    print("throwaway user created", flush=True)
    d = None
    try:
        d, base = make_driver()
        d.set_script_timeout(20)
        print("extension base:", base, flush=True)

        # 1. Signed out: confirmation page queues the log, toast + badge count.
        d.get(GH_CONFIRM)
        check("signed-out: toast on Greenhouse confirmation", wait_for(lambda: toast_present(d)))
        d.save_screenshot(str(OUT / "1-signed-out-toast.png"))
        q = popup_eval(d, base, "const g = await api.storage.local.get('primora:pending-logs'); return g['primora:pending-logs'] ?? [];")
        check("signed-out: log queued in storage", isinstance(q, list) and len(q) == 1, str(q)[:160])
        badge = popup_eval(d, base, "return await api.action.getBadgeText({});")
        check("signed-out: badge shows queue count", badge == "1", f"badge={badge!r}")

        # 2. Sign in through the popup; queue flushes.
        open_popup(d, base)
        WebDriverWait(d, 10).until(lambda x: x.find_elements(By.CSS_SELECTOR, "input[type=email]"))
        d.find_element(By.CSS_SELECTOR, "input[type=email]").send_keys(email)
        d.find_element(By.CSS_SELECTOR, "input[type=password]").send_keys(password)
        d.find_element(By.XPATH, "//button[normalize-space()='Sign in']").click()
        signed = wait_for(lambda: email in d.find_element(By.TAG_NAME, "body").text)
        check("popup: email sign-in shows the account", signed)
        got = wait_for(lambda: rows(user_id))
        check("queue synced after sign-in", got and len(got) == 1, json.dumps(got)[:200])
        if got:
            check("row enriched from Greenhouse API",
                  got[0]["company"] == "Anthropic" and got[0]["source"] == "greenhouse" and got[0]["role"],
                  f"{got[0]['company']} / {got[0]['role']}")
        d.save_screenshot(str(OUT / "2-popup-signed-in.png"))
        badge = popup_eval(d, base, "return await api.action.getBadgeText({});")
        check("badge cleared after sync", badge == "", f"badge={badge!r}")

        # 3. Signed in: revisit = duplicate guard.
        close_popup(d)
        d.get(GH_CONFIRM)
        check("duplicate: toast on revisit", wait_for(lambda: toast_present(d)))
        time.sleep(2)
        check("duplicate guard: still one row", len(rows(user_id)) == 1)
        badge = popup_eval(d, base, "return await api.action.getBadgeText({});")
        check("duplicate: badge flashes '='", badge == "=", f"badge={badge!r}")

        # 4. Embedded Greenhouse inside a company page (iframe, all_frames).
        requests.delete(f"{URL}/rest/v1/job_applications", headers=ADMIN, params={"user_id": f"eq.{user_id}"}).raise_for_status()
        close_popup(d)
        d.get("https://example.com/")  # stands in for a company career page
        d.execute_script(
            "document.body.innerHTML = '';"
            "const f = document.createElement('iframe'); f.id = 'gh'; f.src = arguments[0];"
            "f.style.width = '800px'; f.style.height = '600px'; document.body.appendChild(f);", GH_EMBED)
        got = wait_for(lambda: rows(user_id), timeout=20)
        check("embedded iframe: logged with signed-in session", got and len(got) == 1, json.dumps(got)[:200])
        d.switch_to.frame(d.find_element(By.ID, "gh"))
        check("embedded iframe: toast inside the frame", wait_for(lambda: toast_present(d)))
        d.switch_to.default_content()
        d.save_screenshot(str(OUT / "4-embedded.png"))

        # 5. Popup status change.
        open_popup(d, base)
        sel = wait_for(lambda: d.find_elements(By.CSS_SELECTOR, "select.status-select"))
        if sel:
            Select(sel[0]).select_by_value("interview")
            st = wait_for(lambda: rows(user_id)[0]["status"] == "interview")
            check("popup: status change saved", st)
        else:
            check("popup: status change saved", False, "no status select in popup")
        d.save_screenshot(str(OUT / "5-popup-status.png"))

        # 6. Manual "I applied" logic + Google redirect URL (APIs the popup relies on).
        tabs = popup_eval(d, base, "const t = await api.tabs.query({active: true, currentWindow: true}); return t.map(x => x.url);")
        check("tabs.query works from extension page", isinstance(tabs, list) and len(tabs) == 1, str(tabs))
        redirect = popup_eval(d, base, "return api.identity.getRedirectURL();")
        check("identity.getRedirectURL available", isinstance(redirect, str) and redirect.startswith("https://"), redirect)

        # 7. Manual "I applied" on another site (Firefox only: needs a background tab for the popup).
        if BROWSER == "firefox":
            close_popup(d)
            d.get("https://example.com/")
            before = set(d.window_handles)
            with d.context(d.CONTEXT_CHROME):
                # A real toolbar click is what grants activeTab: pin the button and click it.
                d.execute_script(
                    "const w = Services.wm.getMostRecentWindow('navigator:browser');"
                    "const id = 'primora_primora_app-browser-action';"
                    "w.CustomizableUI.addWidgetToArea(id, w.CustomizableUI.AREA_NAVBAR);"
                    "w.document.getElementById(id).querySelector('.unified-extensions-item-action-button').click();")
                time.sleep(2)
                d.execute_script(
                    "Services.wm.getMostRecentWindow('navigator:browser').gBrowser.addTab(arguments[0],"
                    " {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});",
                    f"{base}/popup.html")
            new = wait_for(lambda: list(set(d.window_handles) - before))
            time.sleep(3)  # let the popup mount and read the active tab (example.com)
            d.switch_to.window(new[0])
            btn = wait_for(lambda: d.find_elements(By.XPATH, "//button[normalize-space()='I applied']"))
            company = d.find_element(By.CSS_SELECTOR, "input[placeholder=Company]").get_attribute("value") if btn else None
            check("manual: 'This page' prefilled from the active tab", btn and company, f"company={company!r}")
            d.find_element(By.CSS_SELECTOR, "input[placeholder=Role]").send_keys("Test Role")
            d.save_screenshot(str(OUT / "7-manual.png"))
            btn[0].click()
            got = wait_for(lambda: [r for r in rows(user_id) if r["source"] == "manual"])
            check("manual: 'I applied' saved a row", got and got[0]["url"].startswith("https://example.com"), json.dumps(got)[:200])
            d.close()
            d.switch_to.window(MAIN["handle"])

        # 9. Workday, Eightfold, Ashby custom text, Glassdoor -> Indeed Apply.
        close_popup(d)
        clear_rows(user_id)
        site_checks(d, user_id)
        resume_checks(d, user_id)

        # 10. Firefox lets people revoke site access; the popup then offers to restore it.
        if BROWSER == "firefox":
            gone = popup_eval(d, base, "return await api.permissions.remove({origins: ['*://*.eightfold.ai/*']});")
            open_popup(d, base)
            banner = wait_for(lambda: d.find_elements(By.XPATH, "//button[normalize-space()='Allow job sites']"))
            check("site access: popup offers to restore revoked access", gone and banner, f"removed={gone!r}")
            d.save_screenshot(str(OUT / "10-site-access.png"))
            close_popup(d)

        # 8. "Open dashboard" opens the in-extension dashboard, signed in with the popup's session.
        open_popup(d, base)
        link = wait_for(lambda: d.find_elements(By.XPATH, "//a[contains(., 'Open dashboard')]"))
        before = set(d.window_handles)
        link[0].click()  # opens dashboard.html in a new tab and closes the popup tab
        if BROWSER == "firefox":
            new = wait_for(lambda: [h for h in d.window_handles if h not in before])
        else:
            # ChromeDriver doesn't hand out tabs an extension creates; find it through CDP, then load it directly.
            d.switch_to.window(MAIN["handle"])
            new = wait_for(lambda: [t for t in d.execute_cdp_cmd("Target.getTargets", {})["targetInfos"]
                                    if t["type"] == "page" and t["url"] == f"{base}/dashboard.html"])
        check("dashboard: link opens a new tab", new)
        if new:
            if BROWSER == "firefox":
                d.switch_to.window(new[0])
            else:
                d.switch_to.new_window("tab")
                d.get(f"{base}/dashboard.html")
            # Desktop size: below 760px the dashboard switches to its phone layout (which hides the email).
            d.set_window_size(1400, 1000)
            check("dashboard: extension page, not localhost",
                  wait_for(lambda: d.current_url == f"{base}/dashboard.html"), d.current_url)
            body = wait_for(lambda: email in (t := d.find_element(By.TAG_NAME, "body").text) and "Anthropic" in t and t)
            check("dashboard: signed in and lists applications", body, (body or "")[:120].replace("\n", " | "))
            resume_cell = wait_for(lambda: d.find_elements(By.XPATH, "//table[contains(@class,'apps')]//td[contains(@class,'c-resume')]//button[normalize-space()='Jane Doe Resume.pdf']"))
            check("dashboard: rows show their resume", resume_cell)
            # Attach from the dashboard on a row without one (a third, new file).
            no_resume = [r for r in rows(user_id) if not r["resume_id"]]
            check("dashboard: setup has a row without a resume", bool(no_resume), str(len(no_resume)))
            if no_resume:
                target = no_resume[0]
                pick = d.find_elements(By.XPATH, f"//table[contains(@class,'apps')]//tr[contains(., {json.dumps(target['company'])})]//input[@type='file']")
                pick[0].send_keys(fake_pdf("Jane Doe Resume v3.pdf", "resume C"))
                got = wait_for(lambda: (r := row_with(user_id, target["posting_key"])) and r["resume_id"] and r)
                check("dashboard: 'Attach resume' links a resume", got and len(resumes(user_id)) == 3, json.dumps(got)[:160])
            # Hits per resume. v1 is on two applications: one got an interview and was then rejected,
            # the other has had no answer for 40 days (no response). Later it gets an OA: rate goes up.
            by_name = {r["file_name"]: r["id"] for r in resumes(user_id)}
            v1 = [r for r in rows(user_id) if r["resume_id"] == by_name.get("Jane Doe Resume.pdf")]
            check("hits: setup has v1 on two applications", len(v1) == 2, str(len(v1)))
            if len(v1) == 2:
                hit, quiet = v1
                stage_checks(user_id, hit["posting_key"])
                patch_row(user_id, hit["posting_key"], {"status": "interview"})
                patch_row(user_id, hit["posting_key"], {"status": "rejected"})
                old = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 40 * 86400))
                patch_row(user_id, quiet["posting_key"], {"status": "applied"})
                patch_row(user_id, quiet["posting_key"], {"status_updated_at": old})
                d.refresh()
                wait_for(lambda: email in d.find_element(By.TAG_NAME, "body").text)
            # The results panel is always shown below the table (no toggle since the Sapphire redesign).
            listed = wait_for(lambda: "Jane Doe Resume v3.pdf" in d.find_element(By.CSS_SELECTOR, ".resume-list").text)
            check("dashboard: Resumes list shows each version once", listed)
            v1_row = lambda: d.find_element(By.XPATH, "//li[contains(@class,'hit-row')][.//button[normalize-space()='Jane Doe Resume.pdf']]")
            first = wait_for(lambda: "1 / 2 hits · 50%" in v1_row().text and v1_row().text)
            check("hits: interview-then-rejected is a hit, 40 days quiet is a miss", first, (first or "")[:80].replace("\n", " | "))
            segs = [e.get_attribute("class") for e in v1_row().find_elements(By.CSS_SELECTOR, ".seg")]
            check("hits: bar has an interview segment and a no-hit segment", segs == ["seg seg-interview", "seg seg-miss"], str(segs))
            d.execute_script("arguments[0].dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))",
                             v1_row().find_element(By.CSS_SELECTOR, ".seg-miss"))
            tip = wait_for(lambda: v1_row().find_element(By.CSS_SELECTOR, ".hit-tip").text)
            check("hits: hovering a segment explains it", tip == "No response: 1", tip)
            d.save_screenshot(str(OUT / "8-dashboard.png"))
            # Stage checkboxes filter the table; several can be on at once; "Clear all" resets.
            table_rows = lambda: d.find_elements(By.CSS_SELECTOR, "table.apps tbody tr")
            total = len(table_rows())
            stage_box = lambda label: d.find_element(By.XPATH, f"//fieldset[contains(@class,'filters')]//label[contains(., {json.dumps(label)})]//input")
            stage_box("Rejected").click()
            only = wait_for(lambda: (rs := table_rows()) and len(rs) < total and rs)
            statuses = [Select(r.find_element(By.CSS_SELECTOR, "select.status-select")).first_selected_option.get_attribute("value") for r in (only or [])]
            check("filters: a stage checkbox narrows the table", only and set(statuses) == {"rejected"}, f"{total} -> {statuses}")
            stage_box("Applied").click()
            both = wait_for(lambda: len(table_rows()) > len(only or []) and table_rows())
            check("filters: two stages at once show both", both, str(len(both or [])))
            d.find_element(By.XPATH, "//button[normalize-space()='Clear all']").click()
            check("filters: 'Clear all' shows everything again", wait_for(lambda: len(table_rows()) == total), str(len(table_rows())))
            if len(v1) == 2:
                # The quiet one hears back after counting as no response: set OA from the dashboard.
                company = quiet["company"]
                sel = d.find_element(By.XPATH, f"//table[contains(@class,'apps')]//tr[contains(., {json.dumps(company)})]//select[contains(@class,'status-select')]")
                Select(sel).select_by_value("oa")
                late = wait_for(lambda: "2 / 2 hits · 100%" in v1_row().text and v1_row().text)
                check("hits: a late OA raises the hit rate", late, (late or "")[:80].replace("\n", " | "))
                saved = wait_for(lambda: (r := row_with(user_id, quiet["posting_key"])) and r["furthest_stage"] == "oa" and r)
                check("hits: dashboard status change saves furthest stage", saved, json.dumps(saved)[:120])
            d.find_element(By.XPATH, "//button[normalize-space()='Show table']").click()
            table = wait_for(lambda: d.find_element(By.CSS_SELECTOR, ".hit-table").text)
            check("hits: table view lists every resume", table and all(n in table for n in by_name), (table or "")[:100])
            d.save_screenshot(str(OUT / "12-resume-table.png"))
            d.find_element(By.XPATH, "//button[normalize-space()='Show chart']").click()
            d.save_screenshot(str(OUT / "13-resume-chart-after.png"))
            d.find_element(By.XPATH, "//button[normalize-space()='Sign out']").click()
            check("dashboard: sign-out shows the sign-in form",
                  wait_for(lambda: d.find_elements(By.XPATH, "//button[normalize-space()='Create account']")))
        d.switch_to.window(MAIN["handle"])
    except Exception:
        traceback.print_exc()
        check("no exceptions", False)
    finally:
        if d:
            d.quit()
        delete_files(user_id)  # storage files don't cascade with the user
        requests.delete(f"{URL}/auth/v1/admin/users/{user_id}", headers=ADMIN).raise_for_status()
        print("throwaway user deleted", flush=True)
    failed = [n for n, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
