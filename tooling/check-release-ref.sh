#!/usr/bin/env bash
# Accept a release tag only when its commit is on main or on the release
# branch of its own line: v0.2.1 on release/0.2. Both take reviewed pull
# requests with green checks and nothing else (docs/adr/0010).
# Reads the branches from origin. Anything it cannot read is a refusal.
#   usage: tooling/check-release-ref.sh vMAJOR.MINOR.PATCH
set -euo pipefail

tag="${1:?usage: tooling/check-release-ref.sh vMAJOR.MINOR.PATCH}"
if ! [[ "$tag" =~ ^v([0-9]+\.[0-9]+)\.[0-9]+$ ]]; then
  echo "$tag is not a release tag" >&2
  exit 1
fi

for branch in main "release/${BASH_REMATCH[1]}"; do
  if git fetch --quiet origin "+refs/heads/$branch:refs/remotes/origin/$branch" 2>/dev/null &&
    git merge-base --is-ancestor "refs/tags/$tag" "refs/remotes/origin/$branch"; then
    echo "$tag is on $branch"
    exit 0
  fi
done

echo "$tag is neither on main nor on release/${BASH_REMATCH[1]}" >&2
exit 1
