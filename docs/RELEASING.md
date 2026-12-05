# Releasing Primora

Firefox releases are automatic: pushing a version tag (`v0.2.0`) runs
`.github/workflows/release-firefox.yml`, which signs the add-on on addons.mozilla.org (AMO)
and attaches the signed `.xpi` to a GitHub release. Chrome Web Store isn't wired up yet.

## Cut a release

```sh
git checkout main && git pull
scripts/release.sh 0.2.0
```

The script checks you're on an up-to-date, clean `main` and that the version is new and higher,
sets it in `extension/package.json` (and the lockfile), commits `Release v0.2.0`, tags `v0.2.0`,
and asks before pushing. Pushing starts the workflow. Watch it with
`gh run watch` or on the repo's **Actions** tab.

Every release needs a new version number: AMO never accepts the same one twice, even if the
first upload failed review.

## What the workflow does

1. **Check** (no access to the AMO keys): the tag matches `extension/package.json`, the tagged
   commit is on `main`, `npm ci`, type check, shared tests. Anything failing stops the release.
2. **Sign and publish** (GitHub environment `amo`, which only `v[0-9]*` tags can use):
   writes `extension/.env.production` from the repo secrets, `npm run zip:firefox` (the build plus the
   sources zip defined in `wxt.config.ts`), `web-ext lint` (errors fail, warnings don't), then
   `web-ext sign` with the sources zip and a note for reviewers pointing at
   `extension/SOURCE_CODE_REVIEW.md`. Last, a GitHub release with the signed `.xpi` and the sources zip.

## Secrets

| Where | Name | What |
|---|---|---|
| Environment `amo` | `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` | AMO → Tools → Manage API Keys |
| Repository | `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Same values as `extension/.env.production` (public; they ship in the add-on) |

## Unlisted vs listed

The channel and wait time are at the top of the workflow:

- **Unlisted** (now): `AMO_CHANNEL: unlisted`, `AMO_APPROVAL_TIMEOUT_MS: '900000'`. AMO signs in
  minutes; install the `.xpi` from the GitHub release. Installed copies don't update themselves:
  install each new `.xpi` by hand.
- **Listed** (public): first fill in the listing on AMO (description, categories, license,
  privacy policy, screenshots). Then set `AMO_CHANNEL: listed` and `AMO_APPROVAL_TIMEOUT_MS: '0'`:
  a person reviews each version, which can take days, so the run shouldn't wait. Firefox updates
  listed installs on its own.

## If it fails

- **Check job failed:** nothing reached AMO. Fix it, then release a new version (the tag and
  version commit already exist; don't reuse the number).
- **Signing timed out** (unlisted took over 15 min): the upload worked. Download the signed file
  from the AMO Developer Hub. Re-running won't help, because AMO already has that version.
- **AMO rejected it** (validation errors in the log): fix and release a new version.
