# Primora -- Build Tracker (v2)

**PRD:** `docs/PRD.md` (v2, rescoped 2026-10-15; source of truth for scope). Vault copy: `Tauros/projects/primora/PRD.md`.
**Status:** in progress
**Previous tracker:** `docs/archive/BUILD-TRACKER-v1-2026-10-08.md` (Phase 0 scaffolding + Phase 1 data work through 1.7, with its full progress log).

Takes Primora from the existing scaffold to a launched Chrome extension + dashboard that logs applications automatically and keeps the promising ones on top. Order: Supabase + auth, then the extension logger (the part Daniel needs while applying), then the dashboard, then launch.

**Legend:** `[~]` built, waiting on Daniel's live test; `[x]` verified live.

**Hard rules**
- Never commit secrets. The Supabase anon key is public by design; the service-role key never goes in client code or git.
- RLS on every user table (`user_id = auth.uid()`).
- No scraping beyond the page the user is on. Content scripts read only the application page being submitted.
- Check real pages before writing a detector.

**Working mode** `[ASSUMPTION: confirm with Daniel]`
- Tauros builds each phase in one batch; per-item recap + phase summary in chat and in the progress log; stop and ask on judgment calls.
- Daniel tests live after each phase before the next one starts.

**Parked (not deleted):** `pipeline/` (Phase 1 data: openings, tiers, backtests), `api/`, `modal_app.py`. Kept for later "opens soon" reminders.

---

## Phase 0 -- Foundation
- [~] **0.1 Repo cleanup.** README reflects v2 (extension + dashboard + Supabase; pipeline/api/modal marked parked). Done: README updated.
- [x] **0.2 Supabase + v2 schema.** Supabase project linked; new migration with only `job_applications` (see PRD section 7) + RLS + unique (user_id, url). v1 tables left in place (drop by hand if wanted). Done: table visible; a signed-in user can insert/read their own rows and can't read another user's.
- [x] **0.3 Dashboard sign-in.** supabase-js + Google sign-in in `web/`. Done: signs in, shows the user's email.

## Phase 1 -- Extension logging
- [x] **1.1 Extension sign-in.** Google via `chrome.identity.launchWebAuthFlow` + Supabase OAuth; session stored in `chrome.storage`. Fallback: email + password. Done: popup shows the signed-in email after a browser restart.
- [~] **1.2 Manual "I applied."** Popup button prefilled from the active tab (company, role, URL); editable before saving. Done: a manual log shows up in Supabase.
- [~] **1.3 Greenhouse detection (hosted boards).** Inspect real pages; pick the signal (confirmation page, submit request, or form submit). Log company, role, URL, date, source. Done: a real or test application gets logged automatically.
- [~] **1.4 Greenhouse detection (embedded iframes)** on company career pages. Done: verified on 2 companies that embed Greenhouse.
- [~] **1.5 Ashby detection.** Done: verified on a real Ashby posting.
- [x] **1.6 Duplicate guard + feedback.** Same URL twice → one row; a small toast/badge confirms "Logged: Company, Role." Done: double submit gives one row and one confirmation.
- [~] **1.7 Firefox port.** Firefox is Daniel's default browser. Build the extension for Firefox with WXT (`wxt build -b firefox`) and fix what differs from Chrome: sign-in (`chrome.identity.launchWebAuthFlow` vs `browser.identity`; the Firefox redirect URL must be allowed in Supabase), content scripts in all frames for embedded Greenhouse, storage, toast + badge. Load via `about:debugging` > This Firefox > Load Temporary Add-on. Done: email sign-in, a Greenhouse confirmation logs with a toast, duplicate guard, and popup status change all work in Firefox; the Chrome build still works. Built + passed headless (Tauros, 2026-10-15); waiting on Daniel's real Firefox.
- [~] **1.8 More sites + missed-log fixes** (2026-12-03). Workday, Eightfold, Indeed Apply (incl. Glassdoor Easy Apply) watchers; Ashby custom thank-you text; queue retries on its own; popup restores revoked Firefox site access. Done: e2e passes on stand-in pages on the real domains; still to see on real submits.
- [~] **1.9 Resumes** (2026-12-04). Store the resume used in each application, once per distinct file. Done: e2e covers capture on submit, cover letter skipped, reuse of a stored copy, toast "Add resume", dashboard attach + Resumes list; still to see on real submits.

## Phase 2 -- Dashboard
- [x] **2.1 Applications list.** Priority sort (offer → interview → OA → applied → likely ghosted → rejected, newest first within each); auto-ghost display rule (applied + no change in 30 days). Done: renders Daniel's real applications in the right order.
- [x] **2.2 Status updates.** Change status from the dashboard and the popup; "still alive" resets the ghost clock. Done: an edit in the popup shows on the dashboard.
- [x] **2.3 Edit, delete, search.** Done: works end to end.
- [ ] **2.4 Dogfood week.** Daniel uses it for his own applications for a week. Done: a list of what annoyed him, fixes triaged.

## Phase 3 -- Launch prep
- [ ] **3.1 Privacy policy.** What the extension reads and stores. Done: published page.
- [x] **3.2 Dashboard inside the extension** (replaces hosting; Daniel's call 2026-10-15). Full-tab `dashboard.html` opened from the popup's "Open dashboard", sharing the popup's session and theme. Done: e2e passes on both browsers (Firefox 21/21, Chrome 19/19); shipped in 0.1.1.
- [ ] **3.3 Chrome Web Store.** Developer account (one-time fee), listing, review. Done: approved and installable.
- [ ] **3.4 First users.** Onboard 5 AI Club members. Done: 5 active users + feedback notes.
- [ ] **3.5 Success check** against PRD section 6. Done: numbers written down.
- [~] **3.6 Automated releases.** Version tag → GitHub Actions → AMO (unlisted) + GitHub release with the signed `.xpi` (`docs/RELEASING.md`). Done: first tagged release signed. Chrome Web Store later.

## Later (from PRD)
"Opens soon" reminders from last year's dates (uses parked Phase 1 data), on-page posting context, Workday detection, Gmail outcome detection, CSV export.

---

## Progress log
- 2026-10-15: **Rescoped to v2** (Daniel's call). Survival model cut: per-company data too thin, and "about when it opened last year" is the useful estimate anyway (1.7 backtest: ~26 days off for tiered companies). Email/Gmail cut for now. MVP = submit interceptor (Greenhouse + Ashby, manual button elsewhere) + applications dashboard + status updates, sorted by how promising. Auto-ghost after 30 days with no change, computed on read. Dropped FastAPI + Modal; both clients talk to Supabase directly with RLS. Phase 1 data work parked for future reminders. Old PRD and tracker archived in `docs/archive/`. **Next:** 0.1-0.3.

- 2026-10-15: **Built 0.1 through 2.3 in one pass** (Daniel: "just build it all now following the PRD"). Waiting on Daniel's live test.
  - 0.1: README rewritten for v2; `docs/TESTING.md` added.
  - 0.2: `supabase/migrations/20261015000000_v2_job_applications.sql`: new table `job_applications` (RLS, unique user+posting_key, trigger restarts the ghost clock on status change). Named `job_applications` because dropping the v1 tables was blocked as destructive; they stay, unused. **Not pushed yet: the `primora` Supabase project is paused** (DNS gone); restore it, then `supabase db push`.
  - 0.3 / 1.1: email + password sign-in in both clients; Google sign-in wired (dashboard redirect; extension via `chrome.identity.launchWebAuthFlow` in the background worker) but needs the Google provider configured in Supabase.
  - 1.2: popup "I applied", prefilled from the tab title (Greenhouse "Job Application for X at Y", Ashby "X @ Y", "Company Careers | Role").
  - 1.3 / 1.4: checked real pages first. Greenhouse confirmation is `/<board>/jobs/<id>/confirmation` (hosted) or `/embed/job_app/confirmation?for=&token=` (iframe); content script runs in all frames. Fallback: "Thank you for applying" after a seen submit click. Names cleaned via the public boards API.
  - 1.5: Ashby stays on `/application` and shows "Your application was successfully submitted" (default text, found in Ashby's bundle); weaker phrases count only after a seen submit.
  - 1.6: posting keys (`greenhouse:board:id`, `ashby:org:id`, normalized URL) + upsert ignore; toast in-page; logs queue while signed out and sync on sign-in (badge shows the count).
  - 2.1 to 2.3: dashboard grouped by priority, filter chips with counts, search, add/edit/delete with inline confirm, "Still alive" on auto-ghosted rows, refresh on tab focus. Shared logic in `shared/applications.ts` (6 tests pass: `node --test shared/*.test.ts`). Theme tokens in `shared/theme.css` for Daniel's theme later.
  - **Next:** Daniel restores Supabase + tests per `docs/TESTING.md`; then 2.4 dogfood week.
- 2026-10-15: Daniel restored the Supabase project; `supabase db push` applied the v2 migration. Database end-to-end check with two throwaway users (deleted after): insert, duplicate ignored, other user can't read or insert, status change restarts the ghost clock, signed-out sees nothing. All 6 pass. 0.2 verified.
- 2026-10-15: **Daniel's live browser test.** Account created + signed in on the dashboard (email/password); extension loaded unpacked and signed in. Greenhouse confirmation URL → toast + row on the dashboard; refresh → "already logged", no duplicate; popup "This page" status change to Interview → dashboard regrouped. Verified: 0.3, 1.1 (email; Google not configured), 1.6, 2.2. 1.3 confirmation-URL path verified; a real submit still to watch.
- 2026-10-15: Live test found a bug: a backdated manual entry never showed as likely ghosted (its clock started at save time). Fixed in `c69920b` (clock starts at the applied date). Retested by Daniel: ghosted + "Still alive" work; add/delete work. Verified 2.1, 2.3. **Still to see live (during the dogfood week):** a real Greenhouse submit, embedded Greenhouse, a real Ashby submit, manual "I applied" on another site, the signed-out queue. **Next:** 2.4 dogfood week; Daniel's theme; Google sign-in setup.

- 2026-10-15: Added **1.7 Firefox port** (Daniel's default browser). **Next session starts here**, then 2.4 dogfood week, Daniel's theme, Google sign-in setup.
- 2026-10-15: **Built 1.7 Firefox port** (Daniel: "get it ported to firefox, and test it yourself in a headless browser").
  - `wxt.config.ts`: `manifestVersion: 3` for every browser. WXT's Firefox default was MV2, where `browser.action` doesn't exist, so the badge calls would have thrown and the content script would never get a reply. Firefox gets `browser_specific_settings.gecko` (ID `primora@primora.app`, min Firefox 142, `data_collection_permissions` for AMO). Chrome manifest unchanged.
  - The rest already used WXT's `browser.*`, so no code forks. The toast is now built with DOM calls instead of `innerHTML` (AMO lint flag). `web-ext lint`: 0 errors; only React-internal warnings left.
  - New `extension/e2e/e2e.py` (Selenium, headless, real Supabase, throwaway user deleted after). **Firefox 157: 17/17** (signed-out queue + badge, popup email sign-in, sync, Greenhouse API names, duplicate guard + "=" badge, embedded Greenhouse iframe on another site, popup status change, manual "I applied" after a real toolbar click, `identity.getRedirectURL`). **Chrome (Chrome for Testing): 15/15**, same checks minus the Firefox-only manual one.
  - Google sign-in on Firefox: the code path is the same; Supabase must allow `https://ae1479f9372be75efe117634082fe5cd7148462a.extensions.allizom.org/` (in `docs/TESTING.md`). Not tested (Google provider still not configured).
  - **Next:** Daniel loads `.output/firefox-mv3` in his Firefox (steps in `docs/TESTING.md`), then 2.4 dogfood week, Daniel's theme, Google sign-in setup. A temporary add-on unloads when Firefox quits; for permanent install it needs AMO signing (unlisted is fine), worth adding to Phase 3.

- 2026-10-15: **Makeover: "Bloom" theme** (Daniel: pastel/watercolor, flowers, cutesy but not over the top, soft with sharp edges, easy to switch). Daniel picked Bloom after one round of feedback.
  - Themes are swappable: `shared/theme.css` imports `themes/base.css` (components, tokens only), `themes/classic.css` (the old look, every token listed) and `themes/bloom.css` (all decoration scoped to `[data-theme="bloom"]`). Default in `shared/theme.ts` (`DEFAULT_THEME`); the dashboard header has a Bloom / Classic picker (per browser). The popup always uses the default.
  - Bloom: cream paper grain, a watercolor primrose (the namesake) growing from the bottom-left corner, primrose marks on the logo and status pills, Fraunces headings (bundled, OFL), thin ink outlines + hard offset shadows. Dark mode is a moss-green "night garden" (Daniel didn't like plum).
  - Extension: primrose-outline toolbar icon (source `extension/icon-src/primrose.svg`, rendered by `extension/scripts/render-icons.py`; Firefox switches to a light outline on dark toolbars), pastel pink toast (peach for queued / error). Dashboard favicon is the filled primrose.
  - Checked with headless screenshots (dashboard light/dark/mobile, sign-in, empty state, popup, toast); Firefox e2e still 17/17.
  - **Next:** Daniel's real-Firefox check of 1.7, then 2.4 dogfood week, Google sign-in setup.

---
- 2026-10-15: **Deployment Phase 1 started** (plan: Claude Doc "Primora: Firefox + Chrome Web Store deployment plan"). 0.1.0 uploaded to AMO as unlisted and signed; sources zip now includes `shared/` + `.env.production` (gitignored, local only), clean rebuild matches. **Built 3.2**: the dashboard moved into the extension (`extension/entrypoints/dashboard/`), `WXT_DASHBOARD_URL` removed, e2e step 8 added. Version 0.1.1. `web/` is now unused. **Next:** Daniel uploads 0.1.1 to AMO and reinstalls; then the rest of Phase 2 (privacy policy, Confirm email off, Google sign-in + Supabase plan decisions).

## Resuming this build
Default: `claude --continue` (same folder) or `claude --resume`. In a fresh session: read this tracker, skim `docs/PRD.md`, check `git log` / `git status` against what's marked done, then start at the first unchecked box. Sessions started from the Tauros vault can work here too: orient with this file first, do the work in this repo, and write durable notes back to the vault.
- 2026-12-03: **Built 1.8** (Daniel: Workday never logged; Glassdoor / Ashby sometimes missed; add Eightfold).
  - Causes found: no Workday watcher at all; Glassdoor Easy Apply runs on Indeed Apply (`smartapply.indeed.com`), which nothing watched; Ashby companies can rewrite the thank-you text, and the weaker phrase list missed custom ones; a failed save sat in the queue until the popup was opened; Firefox users can switch off site access, which silently stops the watchers.
  - Workday: `*.myworkdayjobs.com` / `*.myworkdaysite.com`; key `workday:<tenant>:<req id>`, role from the URL slug. Only a button labelled "Submit" arms it (not "Save and Continue" or sign-in), then "Application submitted" / "Congratulations" text logs.
  - Eightfold: `*.eightfold.ai`, key `eightfold:<org>:<pid>`; role read from the page heading at submit; company from "Careers at X". Its public API answers 403, so no name cleanup. Confirmation text not verified against a real submit (the apply form lazy-loads); matches the usual phrasings after a seen submit.
  - Indeed Apply: logs on `/post-apply`. Glassdoor and Indeed job pages record the job when "Easy Apply" / "Apply now" is clicked (`lib/handoff.ts`, storage.local, 1 hour), since the apply site's URL doesn't name the job. Sources `indeed` / `glassdoor`. Selectors are best guesses from known markup; check on a real Easy Apply.
  - Ashby: after a seen submit, the form vanishing for 3 s (same URL) counts as success; broader phrases. A failed submit (form stays) logs nothing.
  - Detector: reads open shadow DOM (and closed, in Firefox), re-checks every second while armed.
  - Queue: retries every 5 min (`alarms` permission), on startup, on token refresh, and after any successful save. A database that rejects a new source (check violation) saves it as `manual` instead of jamming the queue.
  - Migration `20261203000000_more_sources.sql` widens the `source` check. Pushed 2026-12-03.
  - e2e: Firefox 29/29 after the migration push (Chrome 25/26 before it, the one failure being the migration).
- 2026-12-04: **Built 1.9 Resumes** (Daniel: store resumes used in applications, no duplicates; plan reviewed in chat. Choices: same file = same resume for now, text-based later; "Add resume" in the post-submit toast and on the dashboard; ignore cover letters).
  - Capture (`lib/resume-capture.ts`): every watcher listens for a file picked or dropped on the form. PDF/DOC/DOCX up to 10 MB; the text around the input (its id/name/label, then up to 6 wrappers under 600 characters) decides resume vs cover letter / transcript / portfolio (`isResumeUpload` in `shared/resumes.ts`). The file goes to the background right away (Greenhouse redirects on submit) and waits there per tab for 3 hours; a resume picked on a different posting isn't used.
  - Storage: `resumes` table (unique per user + SHA-256; `label` and `parent_id` reserved for history) and private bucket `resumes` at `<user_id>/<sha256>.<ext>`, own-folder policies. `job_applications.resume_id`. Migration `20261204000000_resumes.sql`.
  - Background: saves the resume once, links it; an already-logged posting gets the resume only if it had none. Signed out or failed: the queued log keeps a resume ref, bytes stored once by hash in storage.local and cleaned up after sync. Chrome gets `unlimitedStorage` (10 MB cap otherwise).
  - Toast (`lib/toast.ts`): names the resume; without one it stays 30 s (8 s with), pauses on hover, has a close button and "Add resume". Shadow root now open (tests need it).
  - Dashboard: "Resume: file" link (signed URL, opens in a tab), "Attach resume" / "Change" per row, "Resumes" panel with size, first saved, applications using it.
  - Privacy policy needs a line about storing resumes before public launch.
  - Firefox gotcha: in content scripts `file.arrayBuffer()` returns the page's buffer, and typed-array methods on it throw "Permission denied to access property 'constructor'". Files are read with FileReader (`fileToBase64`) instead.
  - e2e: Firefox 42/42, Chrome 39/39 (migration pushed 2026-12-04).
- 2026-12-04: **Built 3.6 Firefox release workflow** (Daniel: CD to AMO first, other stores later; chose Mozilla's `web-ext sign` over the third-party `hamzahamidi/publish-to-firefox-add-ons` action so the AMO keys only go to Mozilla's tool).
  - `.github/workflows/release-firefox.yml`, on `v[0-9]*` tags: check job (tag = package.json version, commit on `main`, `npm ci`, type check, shared tests), then publish job in environment `amo` (AMO keys; tag rule `v[0-9]*`): `.env.production` from repo secrets, `npm run zip:firefox`, `web-ext lint`, `web-ext sign --channel unlisted --upload-source-code <sources zip>` with approval notes, GitHub release with the signed `.xpi` + sources zip.
  - Channel and approval wait are env values at the top (listed: also set the wait to 0).
  - `scripts/release.sh X.Y.Z`: clean, synced `main`, version must be new and higher, bumps package.json + lockfile, commits, tags, asks before pushing.
  - Verified locally: zips build, lint 0 errors, every `web-ext sign` flag exists in 10.7, the release script against a scratch remote (bad/old/repeat versions, dirty tree, behind origin, decline, push), each workflow check step, actionlint clean. The AMO upload itself is untested until the first real tag.
  - **Next:** Daniel runs `scripts/release.sh 0.2.0` (new sites, resumes, new permissions) and installs the signed `.xpi`.
- 2026-12-05: **v0.1.2 released by the workflow** (first run: AMO signed it, GitHub release has the `.xpi` + sources zip). **Built self-updating unlisted installs** (Daniel: unlisted meant reinstalling every version by hand).
  - Unlisted Firefox builds get `update_url` → `updates/firefox.json` on `main` (raw.githubusercontent.com); `AMO_CHANNEL=listed` builds leave it out (AMO refuses it there).
  - Workflow: lint with `--self-hosted` when unlisted, renames the signed file to `primora-X.Y.Z.xpi`, and after the GitHub release commits the new entry (download link + SHA-256) to `main` via `scripts/add-firefox-update.mjs` (retries if `main` moved).
  - Verified: manifest has/omits `update_url` per channel (Chrome untouched), lint 0 errors as self-hosted (1 error without the flag, hence it), actionlint clean, the update step against a scratch remote (first run, re-run, `main` moved meanwhile, dirty tree, missing `.xpi`), sort order, GitHub release links redirect to a 200 `application/x-xpinstall`.
  - 0.1.2 has no `update_url`: Daniel installs the next release (first with it) by hand; the one after proves the auto-update.
- 2026-12-06: **Built 1.10 Resume hits** (Daniel: show which resumes work; OA counts as a hit; 30 days to match the ghost rule; a late hit must raise the rate).
  - `job_applications.furthest_stage` (applied / oa / interview / offer), kept by a trigger (`20261205000000_furthest_stage.sql`, pushed 2026-12-06): rises with the status, stays on rejected / ghosted, drops when the status moves back to an earlier stage (a correction), can't be written directly. Backfilled from the current status; interviews that already ended in a rejection can't be recovered.
  - `shared/resume-stats.ts`: outcome per application (furthest stage, else rejected / no response by the ghost rule, else waiting); per resume: hits, settled, rate = hits / settled, low sample under 10 settled. Computed on every load, so a late OA raises the rate.
  - Dashboard Resumes panel: one bar per resume (length = applications), segments offer / interview / OA (one hue, dark to light), no hit (gray), waiting (hatched); "3 / 12 hits · 25%", waiting count, low-sample note; hover/focus tooltips; table view. Colors are theme tokens (`--hit-*`, `--miss`, `--wait`) in classic and bloom, light and dark, checked with the dataviz validator (the status-pill colors failed: OA purple and interview blue merge for colorblind readers). Status changes read the row back so the chart updates at once.
  - e2e: Firefox 51/51, Chrome 48/48 (trigger rules, the 50% then 100% after a late OA from the dashboard, segments, tooltip, table). Screenshots checked in both themes, light and dark.
