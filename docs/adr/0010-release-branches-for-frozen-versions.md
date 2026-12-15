# 0010: a frozen version is fixed on a release branch

- Status: Accepted
- Date: 2026-12-15
- Extends: [ADR 0004](0004-versioning-from-tags.md), which tagged releases on
  `main` only

## Context

Testers hold a version. `main` has moved on, and a defect in that version
needs a fix that carries nothing else. The pipeline refused a build like
that: `release.yml` and the factory accepted a tag only when its commit was on
`main`, and release-please ran on `main` alone.

Three ways out were compared.

|                                    | Carries only the fix                                | Review and checks on the fix          | Cost                                                                                           |
| ---------------------------------- | --------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **A release branch per line**      | Yes                                                 | The same as `main`, through a ruleset | Two more rulesets and a second release-please configuration                                    |
| **Merge the fix branch to `main`** | Yes, once a merge commit puts the tag inside `main` | Only when the merge reaches `main`    | `main` gives up squash-only merges, the tag is made by hand, and the build waits for the merge |
| **Fix on `main` and release it**   | No                                                  | Already there                         | None, and the testers receive everything merged since                                          |

## Decision

A version is frozen by cutting `release/X.Y` from its tag. Fixes land there
by pull request, and the patch versions of that line are released from it.

- **`release.yml` accepts a tag on `main` or on the release branch of its own
  line**: `v0.2.1` on `release/0.2`, never on `release/0.3`.
  `tooling/check-release-ref.sh` decides. The factory's `load_release` node
  asks the same before it shows anybody an approval.
- **Release branches get the rules of `main`**: pull requests, squash merges
  and the same required checks (`.github/rulesets/release.json`).
- **Only an administrator creates a release branch**
  (`.github/rulesets/release-creation.json`). The checks do not run on a
  creation, and the release build trusts the branch, so whoever creates it
  answers for its first commit being the frozen tag. The rule has a file of
  its own because a bypass covers every rule of its ruleset.
- **The release workflow refuses to run from any ref but the tag it builds.**
  The check that accepts the tag is read from the tag's own files, and a tag
  must not be able to bring the check for another run.
- **release-please runs on each release branch** and keeps a release pull
  request there. `release-please-config.release-branch.json` sets
  `always-bump-patch`, which its documentation describes as "useful for
  backporting bugfixes to previous major/minor release branches".
- **The line belongs to its branch from the cut on.** `main` moves to the next
  minor with a `Release-As` footer. Without it, `main` and the branch both
  propose the same next patch version.
- **A fix returns to `main` as a cherry-pick in a pull request.** The release
  commit of the branch, with its changelog and manifest, stays there.

## Consequences

- The version numbers of ADR 0004 still never repeat, and `versionCode` still
  grows with the version. It does not grow with time: a fix to `0.2` built
  after `0.3.0` has the lower code. Android refuses to install a lower
  `versionCode` over a higher one, so a tester who already has `0.3.0` cannot
  go back.
- A workflow run started from a tag uses the files of that tag, so a version
  tagged before this decision carries the older check and cannot be fixed this
  way.
- The changelog on `main` lists the fix under the next version of `main`. The
  changelog of the patch version is on its branch and in its GitHub release.
- The dependency audit (ADR 0009) runs on release branches too. An exception
  that expires there is renewed or fixed there.
- A release of an old line takes the "Latest" badge of the GitHub releases
  page from a newer version. release-please has a `make-latest` setting that
  the pinned action does not carry yet, so the runbook gives the badge back
  by hand.
- Until both rulesets are applied in GitHub, a release branch takes direct
  pushes. The `store-submission` reviewer is then the only control left
  between such a push and a store (ADR 0008).

## Sources, read on 2026-12-15

- https://github.com/googleapis/release-please-action
- https://raw.githubusercontent.com/googleapis/release-please/main/README.md
- https://raw.githubusercontent.com/googleapis/release-please/main/docs/customizing.md
- https://docs.github.com/en/rest/repos/rules
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository
- https://developer.android.com/studio/publish/versioning
