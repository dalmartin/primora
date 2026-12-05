#!/usr/bin/env bash
# Start a release: bump the extension version, commit, tag, push.
# Pushing the tag runs .github/workflows/release-firefox.yml, which publishes to AMO.
#
#   scripts/release.sh 0.2.0
set -euo pipefail

die() { echo "release: $*" >&2; exit 1; }

version="${1:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "usage: scripts/release.sh X.Y.Z (e.g. 0.2.0)"
tag="v$version"

cd "$(git rev-parse --show-toplevel)"

[ "$(git branch --show-current)" = main ] || die "switch to main first"
[ -z "$(git status --porcelain)" ] || die "commit or stash your changes first"
git fetch -q origin main --tags
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || die "main isn't in sync with origin/main (git pull / push first)"
if git rev-parse -q --verify "refs/tags/$tag" > /dev/null || [ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]; then
  die "tag $tag already exists (AMO never accepts the same version twice)"
fi

current=$(node -p "require('./extension/package.json').version")
# Refuse to go backwards or repeat: AMO rejects versions it has seen.
node -e '
  const [a, b] = process.argv.slice(1).map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) { if (b[i] > a[i]) process.exit(0); if (b[i] < a[i]) break; }
  process.exit(1);
' "$current" "$version" || die "$version isn't newer than the current $current"

(cd extension && npm version "$version" --no-git-tag-version > /dev/null)
git add extension/package.json extension/package-lock.json
git commit -q -m "Release $tag"
git tag -a "$tag" -m "Primora $tag"

echo "Committed and tagged $tag ($current -> $version)."
read -r -p "Push main and $tag now? This starts the AMO release. [y/N] " answer
if [[ "$answer" =~ ^[Yy]$ ]]; then
  git push --atomic origin main "$tag"
  echo "Pushed. Watch it with: gh run watch \$(gh run list --workflow release-firefox.yml -L 1 --json databaseId -q '.[0].databaseId')"
  echo "When it finishes, git pull: the workflow commits updates/firefox.json to main."
else
  echo "Not pushed. Push later with: git push --atomic origin main $tag"
  echo "Or undo with:              git tag -d $tag && git reset --hard HEAD~1"
fi
