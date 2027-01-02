# How to publish this branch from your machine

This zip contains the complete repository **including `.git/`**, with the
finished feature branch `feature/message-history-d6-power-control` already
committed and verified. The GitHub branch already exists with the first
commit (`49b7e99`, protocol definitions); your push adds the remaining
implementation commit (`c2a684a`) as a clean fast-forward.

## 1. Push (about 10 seconds)

Unzip anywhere, then:

```bash
cd d6-smart-remote
git push origin feature/message-history-d6-power-control
```

No force flags needed — the push is a fast-forward. If your GitHub login is
not configured on that machine, open the link git prints and authenticate.

> Alternative (uploading files through the GitHub web UI instead of git):
> you can skip `.git` entirely and upload the files to the existing branch —
> but then make sure `shared/protocol/src/index.ts` keeps THIS zip's version
> (the one already on the branch is functionally identical but ordered
> slightly differently; this zip's copy is the one the test suite ran
> against).

## 2. Open the pull request

```bash
gh pr create \
  --base main \
  --head feature/message-history-d6-power-control \
  --title "feat: persistent message history + D6 power control (v1.4.0)" \
  --body-file PR-BODY.md
```

Or open it manually: https://github.com/Hachiiki/d6-smart-remote/compare/main...feature/message-history-d6-power-control
and paste the contents of `PR-BODY.md`.

## 3. CI runs automatically

- **Web tests** workflow: `npm ci` → typecheck → 33 vitest tests → production
  build (all verified green locally on this exact tree).
- **Android build** workflow: `assembleDebug` + signed `assembleRelease` +
  `testDebugUnitTest`, and uploads `app-debug.apk` as an artifact. The new
  JVM tests (`MessageHistoryStoreTest`, extended `CommandValidatorTest`)
  were also run and passed locally with a standalone Kotlin 2.2.21 compiler.

## What is on the branch

Two commits on top of `main` (`c282fe3`):

1. `49b7e99` — protocol definitions for the three new actions
2. `c2a684a` — everything else: Android implementation, web UI, tests, docs

Do not merge without review, as intended.
