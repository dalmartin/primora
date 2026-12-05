# Releasing Primora

Firefox releases are automatic: pushing a version tag (`v0.2.0`) runs
`.github/workflows/release-firefox.yml`, which signs the add-on on addons.mozilla.org (AMO),
attaches the signed `.xpi` to a GitHub release, and lists it in `updates/firefox.json` so installed
copies update themselves. Chrome Web Store isn't wired up yet.

## Cut a release

```sh
git checkout main && git pull
scripts/release.sh 0.2.0
```

The script checks you're on an up-to-date, clean `main` and that the version is new and higher,
sets it in `extension/package.json` (and the lockfile), commits `Release v0.2.0`, tags `v0.2.0`,
and asks before pushing. Pushing starts the workflow. Watch it with
`gh run watch` or on the repo's **Actions** tab.

The workflow commits `updates/firefox.json` to `main` at the end, so run `git pull` before your
next change or release.

Every release needs a new version number: AMO never accepts the same one twice, even if the
first upload failed review.

## What the workflow does

1. **Check** (no access to the AMO keys): the tag matches `extension/package.json`, the tagged
   commit is on `main`, `npm ci`, type check, shared tests. Anything failing stops the release.
2. **Sign and publish** (GitHub environment `amo`, which only `v[0-9]*` tags can use):
   writes `extension/.env.production` from the repo secrets, `npm run zip:firefox` (the build plus the
   sources zip defined in `wxt.config.ts`), `web-ext lint` (errors fail, warnings don't), then
   `web-ext sign` with the sources zip and a note for reviewers pointing at
   `extension/SOURCE_CODE_REVIEW.md`. Then a GitHub release with the signed `.xpi`
   (`primora-X.Y.Z.xpi`) and the sources zip, and (unlisted only) a commit adding the release to
   `updates/firefox.json`.

## Updates (unlisted)

Unlisted Firefox builds carry `update_url` →
`https://raw.githubusercontent.com/dalmartin/primora/main/updates/firefox.json` (set in
`wxt.config.ts`). Firefox checks it about once a day and installs any newer version listed, from
the GitHub release, checking the file's SHA-256. To check right away: **about:addons → gear →
Check for Updates**.

- Versions before 0.1.3 don't have `update_url`: install the first one that does by hand from its
  GitHub release; after that, updates are automatic.
- `scripts/add-firefox-update.mjs` writes the entries (one per version, sorted). Don't rename the
  file or make the repo private: installed copies would stop finding updates.
- To pull a bad release, remove its entry from `updates/firefox.json` before installs pick it up
  (and release a fixed, higher version; Firefox never downgrades).

## Secrets

| Where | Name | What |
|---|---|---|
| Environment `amo` | `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` | AMO → Tools → Manage API Keys |
| Repository | `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Same values as `extension/.env.production` (public; they ship in the add-on) |

## Unlisted vs listed

The channel and wait time are at the top of the workflow:

- **Unlisted** (now): `AMO_CHANNEL: unlisted`, `AMO_APPROVAL_TIMEOUT_MS: '900000'`. AMO signs in
  minutes; installed copies update from `updates/firefox.json` (above).
- **Listed** (public): first fill in the listing on AMO (description, categories, license,
  privacy policy, screenshots). Then set `AMO_CHANNEL: listed` and `AMO_APPROVAL_TIMEOUT_MS: '0'`:
  a person reviews each version, which can take days, so the run shouldn't wait. The build reads
  `AMO_CHANNEL` and leaves `update_url` out (AMO refuses it on listed versions), and the
  `updates/firefox.json` step is skipped: AMO delivers updates instead. Reviewers rebuilding from
  source need `AMO_CHANNEL=listed npm run build:firefox` (the reviewer note says so).

## If it fails

- **Check job failed:** nothing reached AMO. Fix it, then release a new version (the tag and
  version commit already exist; don't reuse the number).
- **Signing timed out** (unlisted took over 15 min): the upload worked. Download the signed file
  from the AMO Developer Hub. Re-running won't help, because AMO already has that version.
- **AMO rejected it** (validation errors in the log): fix and release a new version.
