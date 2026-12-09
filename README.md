# Duel Binder

A local, offline-first Electron desktop app for cataloging a personal Yu-Gi-Oh! and Pokémon card collection. Users add cards with quantity, set, and rarity, then search and filter them. Card details and images are fetched automatically from the YGOPRODeck API and cached locally. A modern, easy-to-use UI shows collection stats such as total cards and estimated value.

Card data and images come from [YGOPRODeck](https://ygoprodeck.com) and [Yugipedia](https://yugipedia.com); Rush Duel card data and images come from Yugipedia. This project is not affiliated with or endorsed by Konami; Yu-Gi-Oh! is a trademark of Konami.

Pokémon card data comes from [TCGdex](https://tcgdex.dev). This project is not affiliated with or endorsed by The Pokémon Company, Nintendo, Creatures or GAME FREAK, who own Pokémon.

Duel Binder is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. Card data and images from Scryfall.

## Install notes

Release builds are not code-signed by a paid certificate, so the OS warns on first launch:

- **macOS:** the app is ad-hoc signed. Right-click the app and choose Open, or go to System Settings → Privacy & Security and click Open Anyway. Alternatively run `xattr -dr com.apple.quarantine "/Applications/Duel Binder.app"`. The mac build does not auto-update; it shows a notice with a link to the new release.
- **Windows:** the installer is signed (Azure Artifact Signing). Older unsigned releases may make SmartScreen say "Windows protected your PC"; click More info → Run anyway.

## Run

```sh
npm install
npm run dev
```

## Test

```sh
npm run typecheck
npm test
```

## Build

`npm run build:linux`, `npm run build:win` or `npm run build:mac` builds an installer for that OS into `dist/` (build on the target OS).

## Release

One `vX.Y.Z` tag releases every platform at that version. Phones get web-only changes as live updates, without waiting on store review.

1. **Full release** (needed for native changes: `ios/`, `android/`, `capacitor.config.ts`, Capacitor plugins). Bump `version` in `package.json`, commit, then tag `vX.Y.Z` (it must match `package.json`; every workflow checks) and push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.
   - `Release` tests, then builds Linux (AppImage), Windows (NSIS) and macOS (dmg + zip, universal) and publishes them as the latest GitHub release along with the `latest*.yml` update feeds.
   - `iOS` uploads to TestFlight, then brings the App Store to that build (`scripts/asc-submit.py reconcile`, also run hourly by `submit.yml`): it submits the build unless the App Store is already on that version (live, approved, waiting or in review) or it was rejected. An older version waiting or in review is replaced only when live installs already get everything in it as live updates (`scripts/review-required.sh` runs `scripts/native-check.sh`, the phone-shell fingerprint check, against the App Store's live version). One Apple is already reviewing, one with native changes, or one approved but not released yet (releases are manual) stays, and the new build waits in TestFlight until it's live. A failed submission is only a warning; `gh workflow run submit.yml` shows the review status, `-f reconcile=true` runs the hourly step now, and `-f submit=true` submits by hand.
   - `Android` uploads to Play internal testing and attaches the APK.
   - Both also publish the tag's web bundle as a live update. A build that reached TestFlight or Play is tagged `native/<ios|android>/<version>+<build number>`.
2. **Live update** (web-only changes between full releases): `gh workflow run ota.yml` (`-f dry_run=true` to check first). It tests, checks that nothing native changed since the newest `native/*` releases (and the App Store's live version), then publishes the web code to them as the next unused patch version.
3. **Desktop catch-up**: `gh workflow run release.yml -f desktop_release=<that version>` builds only the desktop apps from `main` and publishes them as the latest release `v<that version>`; iOS and Android don't build. The next full release takes a later version.

Windows signing is required: the Windows build signs the installer and `duel-binder.exe` with Azure Artifact Signing (`win.azureSignOptions` in `electron-builder.yml`: account `darkharasho-signing`, profile `public-trust`). It needs the repo secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` (set them with `~/.claude/templates/windows-signing/set-azure-signing-secrets.sh duel-binder`), and fails if the installer's signature isn't valid.

macOS signing is optional. Set the repo secrets `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` to sign and notarize. Without them the mac build is ad-hoc signed and the app shows a download notice instead of auto-installing updates.

## Android app

The phone app (`src/phone`) in a Capacitor shell (`android/`), like the iOS app (`ios/`).

- Build: `npm run build:android`, then `cd android && ./gradlew assembleDebug` (JDK 21 and the Android SDK; `android/local.properties` points at the SDK).
- Signing: one release key, `~/.android-keys/duel-binder-release.jks` with its passwords in `duel-binder-release.txt` next to it. Keep an offline copy, never replace it: installed APKs (and Google Play, which is set up with this same key) only accept updates signed by it. Certificate SHA-256 `C2:CD:AD:90:43:3C:DC:AB:D5:E5:B8:5F:45:90:F6:E4:E1:81:63:37:41:E7:0A:1E:D4:72:26:1A:4F:FB:38:07`.
- CI: the `Android` workflow builds the signed APK and Play bundle on each `v*` tag (and on a manual run) as artifacts. It attaches `Duel-Binder-<version>.apk` to the release only when the repo variable `ANDROID_RELEASE` is `true`; duelbinder.com and the app's update banner offer the APK once a release has it.
