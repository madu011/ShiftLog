# ShiftLog

**Native Android Work Time Tracker**  
Created by Madhuranga Yasanath

ShiftLog is an Android application packaged as an APK. It is not intended to be used as a website. The Android app runs its bundled interface locally inside a native Android shell and stores work records on the device.

## Features

- Dark, responsive, English-only Android app.
- Local device storage with automatic saving.
- Calendar with Work, Off and Holiday day types.
- Separate branch settings and shift templates.
- Branch standard hours and start/end time configuration.
- Single-shift, double-shift/full-day and multiple-shift entries on one calendar date.
- Each shift can use its own branch, shift template and start/end times.
- Daily shift selection, editable times, extra-hour selections and notes.
- 12-hour and 24-hour display settings.
- Configurable weekly recurring off days, reflected in the calendar and reports.
- Weekly, monthly and yearly report filters.
- Full-period Excel and PDF timesheets listing every date in the selected range, including work, off, holiday and no-entry days.
- Daily branch and shift details, user name, start/end times, shift hours, extra hours, daily total and overtime.
- Period summary and branch-by-branch hour totals in exported reports.
- JSON backup and validated restore.
- In-app link to check the latest Android release.

## First launch setup

Configure your own branches, standard working hours and shift templates under **Configure**. Add the shift names and working times that match your workplace before recording work days. No workplace-specific schedule is required by the app.

## Build an Android APK

Requirements: Node.js 20+, Java 21 and Android SDK (provided by GitHub Actions).

Local commands:

```bash
npm install
npm run build
npx cap add android
npx cap sync android
cd android
./gradlew assembleDebug
```

The APK is generated at:

`android/app/build/outputs/apk/debug/app-debug.apk`

## Download the APK from GitHub

Every push to `main` starts the **Build ShiftLog Android APK** workflow. Successful builds also publish a versioned GitHub beta pre-release with the APK attached.

1. Open the repository's **Releases** page.
2. Select the newest **ShiftLog Beta** pre-release.
3. Download `ShiftLog-debug.apk` from its assets.
4. Open the APK on your Android phone and approve installation when Android asks.

The Actions artifact remains available as a secondary download for each successful build.

Releases: https://github.com/madu011/ShiftLog/releases

Workflow page: https://github.com/madu011/ShiftLog/actions

## Updates

The **Backup → App updates** panel checks GitHub Releases automatically when the app opens. When a newer version is published, it displays the version and APK size. Select **Download update** to download the APK inside the app; the screen shows download progress and verifies the downloaded file size and GitHub SHA-256 digest before making the installer available. Select **Install update** to open Android's package installer and approve the update.

Android always requires user confirmation before an APK update can be installed. The updater does not change or delete the app's saved work records, settings, or branches. Android preserves that local data when it accepts the APK as an update to the same package signed with the same certificate.

**Important beta-signing note:** this CI workflow currently creates debug/test-signed APKs. Android only permits an in-place update when the APK signing certificate matches the installed app. GitHub-hosted runners may generate different debug certificates, so a later beta may be rejected as incompatible. The updater cannot bypass Android's signature check. Export a JSON backup before testing a new beta, and do not uninstall the existing app unless you have confirmed that the backup is safely saved. Reliable long-term updates require one permanent private release-signing key stored in GitHub Actions Secrets; never commit that key or its password to this repository.

Older app builds only open the Releases page and do not include the in-app downloader. Upgrade to the first build containing this updater once; subsequent update checks and APK downloads can be done from inside ShiftLog.


## Android app branding

The native Android build generates and installs the ShiftLog brand assets during CI:
- Android adaptive launcher icon (foreground + dark background) for Android 8+.
- Density-specific launcher and round icons for legacy launchers.
- Native launch splash screen using the same ShiftLog calendar/clock artwork.
- App label and manifest icon references set to ShiftLog.
- The build script is `tools/generate_android_icons.py`, with its vector artwork in `resources/shiftlog-icon.svg`.

These resources are written into `android/app/src/main/res` before Gradle packages the APK.

## JSON backup and Google Drive

Open **Backup → Export JSON backup**. Save the exported JSON file to Google Drive. To restore, select a JSON backup from device storage or a connected file provider. ShiftLog validates the file and asks for confirmation before replacing local data.

Backups are manual files, not continuous cloud synchronization. Keep an updated copy in Drive after important changes.

## Data and privacy

App data is stored locally on the Android device. There is no account or remote database in this version. Export JSON backups regularly, especially before uninstalling the app or changing devices.

The JSON backup is versioned using `schemaVersion: 1` and contains profile settings, branches, shift templates and all day records.
