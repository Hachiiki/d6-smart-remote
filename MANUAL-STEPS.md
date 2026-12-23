# D6 Smart Remote — manual signing-fix package

**The bug you hit:** "install failed" when updating, had to uninstall first.
**Root cause:** GitHub Actions was building every release as a **debug APK**.
Every CI runner invents its own throwaway debug signing key, so every release
had a *different* signature — and Android refuses to update an app whose
signature changed ("App not installed"). A fresh install never compares
signatures, which is why delete-then-install always worked.

This package fixes it two ways, and you can do them in either order:

- **Part A** — install the ready-made, properly signed v1.1.2 APK on your TV
  (5 minutes, fixes your TV today, no GitHub needed).
- **Part B** — copy 8 files into the GitHub repo (10 minutes, web UI, no
  coding) so every **future** release is signed with the same stable key and
  the public v1.1.2 release carries the signed APK instead of the broken one.

This signed build also includes the two other fixes already on GitHub main:
the renamed **Display over other apps** card (right below Pairing) and the
OK button no longer behaving like a long press with accessibility enabled.

---

## Part A — fix your TV now

1. Copy `d6-remote-v1.1.2-signed.apk` to the TV stick (USB stick, cloud
   drive, or however you sideloaded the previous version).
2. On the TV: **Settings → Apps → D6 Remote → Uninstall**.
   This one-time uninstall is unavoidable: the installed copy carries one of
   the old random debug signatures, and Android will never accept any other
   key over it. (This is the last time you ever do this.)
3. Open the APK with your file manager and install it.
4. Open D6 Remote and re-do the one-time setup (uninstalling cleared it):
   - re-enter your **Relay WebSocket URL** (`wss://…/ws/device`) and
     Save-and-reconnect,
   - Settings → Accessibility → re-enable **D6 Remote Control** (D-pad),
   - in the app: the **Display over other apps** card (right below Pairing)
     → allow it,
   - grant the notification permission if asked,
   - re-pair the web dashboard with the new 6-digit code.
5. Done. Every future release is signed with this same key, so the in-app
   Updates card installs over this copy — no more uninstalling.

> Note: if you skip Part B, this works today, but the *next* release you
> publish would again be debug-signed by CI and updates would break again.
> Part B makes it permanent.

---

## Part B — fix the repository (GitHub web UI)

Goal: put these 8 files (in `repo-files/`) into
https://github.com/Hachiikki/d6-smart-remote, at the **exact same paths**.

**Upload in this order.** Each commit triggers GitHub Actions, and the order
keeps the intermediate runs tidy:

| # | File to replace on GitHub | How |
|---|---|---|
| 1 | `android-tv/app/build.gradle.kts` | Open the file → pencil ✏️ (edit) → select all → paste the version from `repo-files/` → Commit |
| 2 | `android-tv/keystore/d6-release.keystore.b64` | **Add file → Create new file**, name it exactly `android-tv/keystore/d6-release.keystore.b64` (the slashes create the folders) → paste the whole content of the local file → Commit |
| 3 | `.github/workflows/android-release.yml` | Pencil-edit, replace all, commit |
| 4 | `.github/workflows/android-build.yml` | Pencil-edit, replace all, commit |
| 5 | `README.md` | Pencil-edit, replace all, commit |
| 6 | `docs/INSTALL.md` | Pencil-edit, replace all, commit |
| 7 | `docs/LIMITATIONS.md` | Pencil-edit, replace all, commit |
| 8 | `docs/SECURITY.md` | Pencil-edit, replace all, commit |

Steps 5–8 (docs) trigger nothing — any order is fine there.

**What you will see while committing (all expected):**

- After commit 1: the **Release APK** workflow run shows a red ✗ (the
  signing key isn't on GitHub yet — it deletes the broken v1.1.2 release
  first, then fails at the build). The v1.1.2 release **temporarily
  disappears** from the Releases page. Keep going.
- After commit 2: the next **Release APK** run goes green, builds the signed
  APK and re-publishes **v1.1.2 with `d6-remote-v1.1.2.apk`** (~1 MB).
  The release page is back, now with the signed file.
- Commits 3–4: green runs ("nothing to do" / normal builds).

**If you accidentally upload the keystore before step 1:** no harm — while
the repo still says versionName 1.1.1, the workflow will rebuild the *v1.1.1*
release page with an auto-generated description. The release description text
is cosmetic; the signed APKs are what matter.

### Alternative: single commit with git (cleanest)

If you have git set up, this avoids the intermediate red run entirely:

```bash
git clone https://github.com/Hachiikki/d6-smart-remote.git
cd d6-smart-remote
# copy the 8 files from repo-files/ over the cloned tree, same paths, e.g.:
#   repo-files/android-tv/app/build.gradle.kts        -> android-tv/app/build.gradle.kts
#   repo-files/android-tv/keystore/d6-release.keystore.b64 -> android-tv/keystore/d6-release.keystore.b64
#   repo-files/.github/workflows/*.yml                -> .github/workflows/
#   repo-files/README.md                              -> README.md
#   repo-files/docs/*.md                              -> docs/
git add -A
git commit -m "Sign release APKs with one stable key"
git push
```

One push → one workflow run → v1.1.2 is deleted and re-published signed.

---

## Final verification checklist (after Part B)

1. **Actions tab**: last "Release APK" run green (~10 min after your last
   relevant commit).
2. **Releases page**: v1.1.2 lists `d6-remote-v1.1.2.apk`, about 1 MB
   (not `app-debug.apk`, which was 4.3 MB).
3. **Dashboard update card** (if your TV runs the Part A APK): shows
   "up to date" — TV 1.1.2 = latest release 1.1.2.
4. Optional: download `d6-remote-v1.1.2.apk` from the release page — it is
   interchangeable with the APK in this package (same signing key), so
   either can update over the other.

From now on, publishing a new release = bump `versionName` in
`android-tv/app/build.gradle.kts`, push to main. The workflow signs and
publishes it, and the TV's Updates card installs it **in place**.

---

## Why the signing key can live inside the repo

The keystore is committed base64-encoded so CI signs reproducibly with no
secrets setup. Trade-off: anyone with write access to the repo could sign an
APK Android would accept as an update — an accepted trade-off for a personal
side-loaded project, documented in `docs/SECURITY.md`. If that ever matters,
move the key to GitHub Secrets, rotate it, and uninstall/reinstall once.

## Files in this package

| Path | What it is |
| --- | --- |
| `d6-remote-v1.1.2-signed.apk` | v1.1.2 release APK (versionCode 6), signed with the stable key — ready to sideload |
| `repo-files/` | The 8 repository files to apply in Part B |
| `CHECKSUMS.txt` | SHA-256 checksums + the stable signing certificate fingerprint |
