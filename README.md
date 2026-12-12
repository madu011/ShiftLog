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

The Backup screen's **Check for updates** button opens the official GitHub Releases page. Download the newer APK and approve the Android installer to update the app.

Android requires APKs to be signed with the same signing certificate to update an existing installation without uninstalling. The current CI build creates a debug APK for testing. Before distributing public production updates, configure a private release-signing key in GitHub Actions secrets and use it for every release. Do not publish the private release keystore or its passwords in this repository.

An APK update must be approved by the user through Android's package installer; Android does not allow an ordinary app to silently install its own update.

Beta APKs are debug-signed for testing. Different CI runs may use different debug certificates, so installing a later beta over an earlier one may require uninstalling the old beta first. Export a JSON backup before uninstalling. A production release needs a private signing key stored in GitHub Actions Secrets; never commit that key to the repository.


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
