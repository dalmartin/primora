# Testing Primora in your browser

## One-time setup
1. **Database.** The `primora` Supabase project must be active (free projects pause when idle; restore from the Supabase dashboard). Then from the repo root: `supabase db push`. That creates `job_applications`.
2. **Env file.** `extension/.env.local` holds the project URL + anon key (gitignored; copy from `extension/.env.example`). Release zips read `extension/.env.production` instead (same values, also gitignored).
3. **Extension.** `cd extension && npm install && npm run build`. In Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick `extension/.output/chrome-mv3`. Pin the Primora icon. Click it and **Create account** (email + password), or sign in.
   - Hosted Supabase emails a confirmation link while "Confirm email" is on (Authentication → Providers → Email). Clicking it confirms the account even if the page it lands on doesn't load; then sign in.
   - **Dashboard:** "Open dashboard →" in the popup opens it in a full tab, already signed in.
   - After code changes: `npm run build`, then hit the reload arrow on the extension card. (`npm run dev` also works; it opens a separate Chrome profile with the extension loaded and hot-reloads.)
4. **Firefox (optional).** `cd extension && npm run build:firefox`. In Firefox: `about:debugging` → **This Firefox** → **Load Temporary Add-on…** → pick `extension/.output/firefox-mv3/manifest.json`. It stays loaded until Firefox quits; for a permanent install open the newest `primora-X.Y.Z.xpi` from the repo's GitHub releases in Firefox (from 0.1.3 on it updates itself; see `docs/RELEASING.md`). Pin it from the puzzle-piece (extensions) menu, then click it and sign in.
   - After code changes: `npm run build:firefox`, then **Reload** on the add-on's card. (`npm run dev:firefox` opens a separate Firefox profile with hot reload.)
   - Needs Firefox 142+ (both builds are Manifest V3).

## What to try
- **Greenhouse auto-log without applying anywhere:** open
  https://job-boards.greenhouse.io/anthropic/jobs/4461450008/confirmation
  A green toast should say "Primora logged: Account Executive, AI Native at Anthropic". It appears on the dashboard (refreshes when the tab gets focus). Delete it afterwards. Visiting again says "already logged" (duplicate guard).
- **Embedded Greenhouse:** same with
  https://job-boards.greenhouse.io/embed/job_app/confirmation?for=anthropic&token=4461450008
  (same posting, so it should say "already logged" unless you deleted the first one).
- **Real applications:** apply normally on Greenhouse (`job-boards.greenhouse.io/...` or a company page that embeds it), Ashby (`jobs.ashbyhq.com/...`), Workday (`*.myworkdayjobs.com`), Eightfold (`*.eightfold.ai`), Indeed "Apply now", or Glassdoor "Easy Apply". The toast appears after the confirmation shows (Ashby with a custom thank-you message: about 3 seconds after the form disappears).
- **Resumes:** upload your resume on a real application and submit; the toast says "Resume: <file>". The dashboard row shows it in the Resume column, and **Resume results** (below the table, and summarized in the sidebar) lists it once even after several applications with the same file. Apply somewhere without uploading (Indeed saved resume, Workday "use my last resume"): the toast stays up with **Add resume**. Any dashboard row has **Attach**, or **Change** on hover.
- **Site access (Firefox):** if the popup says "Primora can't see some job sites", click **Allow job sites**. Revoked site access (about:addons → Primora → Permissions) is the usual reason nothing logs.
- **Anywhere else (Lever, iCIMS, company sites, Glassdoor "Apply on employer site" to those):** click the Primora icon → company/role are prefilled from the page → **I applied**.
- **Signed out:** sign out in the popup, visit the confirmation link above. The toast says it's saved for later and the icon shows a count. Sign back in: it syncs.
- **Dashboard:** change statuses in the table (the default sort is furthest along: offer → interview → OA → applied → likely ghosted → rejected). Click column headers to sort, or use the sort menu. Tick several stages in the sidebar; open **Filters** for applied-within, source and resume; remove filters from the tags under the toolbar or with **Clear all**. Press `/` to search. **Add application** and **Edit** open a dialog (Escape closes it); **Delete** asks first. Add one by hand with an "Applied on" date 31+ days ago to see "Likely ghosted" + **Still alive**.
- **Look:** switch the system between light and dark (System Settings → Appearance); the dashboard and popup follow. Narrow the window: Source hides, then Resume, and at phone width the sidebar becomes a top bar and rows become cards. The design rules are in `docs/STYLE-GUIDE.md`.

## Automated check (headless)
`extension/e2e/e2e.py` drives headless Firefox or Chrome with the built extension against the real Supabase project: signed-out queue + badge, popup sign-in and sync, Greenhouse API name cleanup, duplicate guard, embedded Greenhouse iframe, popup status change, (Firefox) manual "I applied", the "Open dashboard" link to the signed-in dashboard page, attaching a resume from the table, resume results (chart, tooltip, table), stage-checkbox filters and "Clear all", and sign-out. The dashboard runs at 1400×1000; screenshots land in `extension/e2e/shots-<browser>/`. It creates a throwaway user with the service-role key from the root `.env` and deletes it afterwards. Run command is at the top of the file.

## Not set up yet
- **Google sign-in** needs a Google OAuth client and the Google provider enabled in Supabase, with these redirect URLs allowed: `https://<extension-id>.chromiumapp.org/` (Chrome extension; the ID is on the `chrome://extensions` card), and `https://ae1479f9372be75efe117634082fe5cd7148462a.extensions.allizom.org/` (Firefox; fixed, derived from the add-on ID `primora@primora.app`). Email + password works without it.
