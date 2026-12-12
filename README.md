# ShiftLog

**Personal Work Time Tracker**  
Created by Madhuranga Yasanath

ShiftLog is a mobile-first, installable work time tracker for recording calendar days, branch-specific shifts, extra hours and reports.

## Included in this foundation

- Dark, responsive, English-only interface.
- Local device storage with automatic saving.
- Calendar with Work, Off and Holiday day types.
- Separate branch settings and shift templates.
- Branch standard hours and start/end time configuration.
- Daily shift selection, editable times, extra-hour selections and notes.
- 12-hour and 24-hour display settings.
- Configurable weekly recurring off days, reflected in the calendar and reports.
- Weekly, monthly and yearly report filters.
- Excel (.xlsx) and PDF export with a separate time-format choice.
- JSON backup and validated restore.
- Android share-sheet support to send JSON backup files to Google Drive.
- Installable Progressive Web App (PWA).
- GitHub Pages deployment workflow and an in-app update prompt.

## Initial sample configuration

The first launch includes two editable example branches:
- Galerija — 7 standard hours.
- Vračar — 8 standard hours.

Each example branch has 1st, Middle and 2nd shift templates. Shift times are intentionally blank. Configure the real start and end times before logging a Work day. Select regular weekly off days under Configure to have them appear in red on the calendar and count in reports.

## Run locally

Requirements: Node.js 20 or later.

```bash
npm install
npm run dev
```

Build the production app:

```bash
npm run build
npm run preview
```

## GitHub Pages deployment

The workflow in `.github/workflows/deploy.yml` builds and deploys the app on every push to `main`.

One-time repository setup:
1. Open **Settings → Pages**.
2. Set **Build and deployment → Source** to **GitHub Actions**.
3. Open **Actions** and check the deployment workflow.

App URL:
https://madu011.github.io/ShiftLog/

After deployment, install the page to the Android home screen from the browser menu. The PWA checks for a new service worker and displays **Update available** when a newer version is deployed. Select **Update now** to activate it and reload the app.

## JSON backup and Google Drive

Open **Backup → Export JSON backup**. On Android, choose Google Drive in the share panel and save the JSON file to Drive. If sharing files is unavailable, ShiftLog downloads the JSON so it can be uploaded manually.

To restore, select a JSON backup from device storage or a connected file provider such as Google Drive. ShiftLog validates the file and requests confirmation before replacing local data.

Backups are manual files, not continuous cloud synchronization. Keep an updated copy in Drive after important changes.

## Updates and Android installer limitations

This repository currently publishes an installable PWA. GitHub Pages publishes new web builds; the service worker checks for a newer version and offers an in-app update/reload action.

A PWA update is not an Android APK installation. A future signed APK can be distributed through GitHub Releases, but Android requires the user to approve installation/update through the system package installer. ShiftLog cannot silently install an APK or bypass Android security confirmation.

## Data and privacy

All app data is stored locally in the browser on the current device. There is no account or remote database in this version. Export JSON backups regularly, especially before clearing app/browser data or changing devices.

The JSON backup is versioned using `schemaVersion: 1` and contains profile settings, branches, shift templates and all day records.
