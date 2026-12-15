#!/usr/bin/env bash
# Create or update a ruleset from its file in .github/rulesets: main.json
# guards main and is the default, release.json guards the release/X.Y branches
# and release-creation.json leaves creating them to administrators.
# Needs the GitHub CLI authenticated as a repository admin.
#   usage: tooling/apply-ruleset.sh <owner>/<repo> [<ruleset file>]
set -euo pipefail

repo="${1:?usage: tooling/apply-ruleset.sh <owner>/<repo> [<ruleset file>]}"
file="${2:-.github/rulesets/main.json}"
name=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['name'])" "$file")
id=$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$name\") | .id")

if [ -n "$id" ]; then
  gh api --method PUT "repos/$repo/rulesets/$id" --input "$file" --jq '.name + " updated: " + .enforcement'
else
  gh api --method POST "repos/$repo/rulesets" --input "$file" --jq '.name + " created: " + .enforcement'
fi
