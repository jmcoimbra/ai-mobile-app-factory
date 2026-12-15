# Runbook: freezing a demo version

How to fix a version testers already have without shipping what was merged to
`main` after it. [ADR 0010](../adr/0010-release-branches-for-frozen-versions.md)
explains the design.

The example freezes `v0.2.0`, releases `v0.2.1` with one fix, and moves `main`
to `0.3.0`. Set these once and the commands below follow:

```bash
REPO=owner/repo        # yours
FROZEN=v0.2.0          # the version the testers have
LINE=0.2               # its major and minor
NEXT_MAIN=0.3.0        # the next minor, for main
FIXED=v0.2.1           # the version the fix will get
TOPIC=checklist-crash  # names the branches of the fix
TITLE="fix: keep the checklist open when a task is deleted"
```

The frozen version must have been tagged after ADR 0010 landed. This prints
the script's path when it was, and an error when it was not:

```bash
git fetch origin --tags
git ls-tree --name-only "$FROZEN" tooling/check-release-ref.sh | grep .
```

## 1. Mark the commit

The release tag is the mark. Never create or move one by hand: merging the
release pull request makes it
([cutting-a-release.md](cutting-a-release.md)). Confirm what the testers have:

```bash
git rev-parse "$FROZEN^{commit}"
git log --oneline "$FROZEN"..origin/main    # what they must not receive
```

## 2. Cut the release branch

Only a repository administrator can create the branch, and what they push is
trusted as it is. Push the commit of the tag, as written here, and nothing on
top of it:

```bash
git push origin "$FROZEN^{commit}:refs/heads/release/$LINE"
```

The branch stays for as long as anybody uses the version. Its ruleset blocks
deletion, and the release build looks for the tag on it.

## 3. Move `main` to the next minor

Do this before the next release pull request on `main` is merged. `main` would
otherwise propose `0.2.1` as well. Merge any ready pull request into `main`
with a `Release-As` footer in the squash commit body:

```bash
READY=123              # the number of that pull request
gh pr merge "$READY" --repo "$REPO" --squash --body "Release-As: $NEXT_MAIN"
```

The release pull request on `main` then reads `release 0.3.0`.

## 4. Fix on the release branch

```bash
git fetch origin
git switch --no-track -c "fix/$TOPIC" "origin/release/$LINE"
# change, test, commit
git push -u origin "fix/$TOPIC"
gh pr create --repo "$REPO" --base "release/$LINE" --title "$TITLE"
```

Bring the fix and nothing else. The pull request runs the same checks as one
into `main`, and is squash-merged.

## 5. Release the fixed version

release-please opens `chore(release/0.2): release 0.2.1` against the release
branch. On a release branch every release bumps the patch version, whatever
the commit types are.

Approve its CI runs and merge it as in
[cutting-a-release.md](cutting-a-release.md), steps 2 and 3. The branch to list
the held runs for is `release-please--branches--release/0.2`:

```bash
gh run list --repo "$REPO" --branch "release-please--branches--release/$LINE" \
  --json databaseId,conclusion,createdAt \
  --jq '.[] | select(.conclusion == "action_required") | "\(.databaseId) \(.createdAt)"'
```

The merge tags the version. Check that the release build will accept it, and
that it carries only the fix:

```bash
git fetch origin --tags
tooling/check-release-ref.sh "$FIXED"
git log --oneline "$FROZEN..$FIXED"
```

The last command lists the fix and the release commit. Anything else means
something came along that the testers should not get.

When `main` already has a newer release, here `v0.3.0`, give it back the "Latest" badge that
GitHub moved to this one:

```bash
gh release edit "v$NEXT_MAIN" --repo "$REPO" --latest
```

## 6. Build it

```bash
npm run factory -w @maf/factory -- release "$FIXED" --store play --flavor public
```

It stops at the submission approval, and it is a dry run unless the operator
flag is set. [cutting-a-release.md](cutting-a-release.md), step 4, covers the
real upload and its second approval.

**A tester with a newer version cannot go back.** Android refuses to install a
lower `versionCode` over a higher one
([Android docs](https://developer.android.com/studio/publish/versioning), read
on 2026-12-15), and `0.2.1` is lower than `0.3.0`. Keep builds of `main` off
the track the frozen version is tested on. Testers in Google Play's internal
test receive only the version on that track
([Play Console help](https://support.google.com/googleplay/android-developer/answer/9845334),
read on 2026-12-15).

## 7. Bring the fix back to `main`

Cherry-pick the squash commit of the fix. Leave the release commit out: its
changelog and version belong to the release branch.

```bash
FIX=$(git log --format=%H --fixed-strings --grep "$TITLE" -1 "origin/release/$LINE")
git switch --no-track -c "port/$TOPIC" origin/main
git cherry-pick -x "$FIX"
git push -u origin "port/$TOPIC"
gh pr create --repo "$REPO" --base main --title "$TITLE"
```

The freeze is finished when that pull request is merged. Confirm that no fix
was left behind. Lines starting with `+` exist only on the release branch, and
only release commits should remain:

```bash
git fetch origin
git cherry -v origin/main "origin/release/$LINE"
```

A cherry-pick that needed conflict resolution also shows up with `+`. Find it
on `main` by the `cherry picked from commit` line that `-x` wrote.

## What was tested

Read and run on 2026-12-15. Nothing was sent to a store, and no branch, tag or
release was created on GitHub.

| Step                        | How it was tested                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before you start, 1, 2, 7   | Every `git` command run against a local bare repository standing in for origin, with `v0.2.0` frozen and later work on `main`. `v0.1.1` was refused, as it predates ADR 0010.               |
| 3, the next minor on `main` | Simulated. release-please 17.6.0, the version in the pinned action, reading that kind of repository in place of GitHub, proposed `0.2.1` for `main` without the footer and `0.3.0` with it. |
| 4, the fix                  | The `git` commands run against the local repository.                                                                                                                                        |
| 5, the release pull request | Simulated the same way: release-please proposed `0.2.1` on `release/0.2`, also with a `feat` commit on the branch. `check-release-ref.sh` and `git log` run against the local repository.   |
| 6, the build                | The factory run against the local repository, up to the submission approval, which was not answered.                                                                                        |

**Not tested, because each one changes GitHub:**

- **The rulesets of the release branches, and cutting a branch under them.**
  `do_not_enforce_on_create` is documented to let a branch be created when a
  check would prevent it. GitHub's page does not say whether the pull request
  rule blocks a creation. If step 2 is refused, that is the rule to look at.
- **The `gh` commands: `pr create`, `pr merge`, `run list`, `release edit`.** Their flags
  were read in the help of the GitHub CLI.
- **release-please opening, updating and tagging on a release branch**, and the
  CI runs it starts there.
- **The release workflow building a tag that is only on a release branch.** The
  script that accepts the tag was tested; the run was not started.
- **What App Store Connect does with `0.2.1` after `0.3.0` was uploaded.** The
  Apple pages read do not settle it. Upload the fix before the next version of
  `main`, or check in TestFlight first.

Replace an entry with what was observed the first time a freeze is done.
