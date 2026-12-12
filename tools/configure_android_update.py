#!/usr/bin/env python3
"""Set the Android version and declare the user-approved APK install permission."""

from __future__ import annotations

import os
import re
from pathlib import Path


def main() -> None:
    version_name = os.environ.get("VITE_APP_VERSION", "").strip()
    version_code = os.environ.get("ANDROID_VERSION_CODE", "").strip()

    if not re.fullmatch(r"0\.1\.0-beta\.\d+", version_name):
        raise SystemExit("VITE_APP_VERSION must be a generated ShiftLog beta version.")
    if not version_code.isdigit() or int(version_code) < 1:
        raise SystemExit("ANDROID_VERSION_CODE must be a positive integer.")

    gradle_file = Path("android/app/build.gradle")
    manifest_file = Path("android/app/src/main/AndroidManifest.xml")
    if not gradle_file.is_file() or not manifest_file.is_file():
        raise SystemExit("The generated Android project is missing expected Gradle or manifest files.")

    gradle = gradle_file.read_text(encoding="utf-8")
    gradle, code_count = re.subn(
        r"(?m)^(\s*versionCode\s+)\d+\s*$",
        lambda match: f"{match.group(1)}{int(version_code)}",
        gradle,
        count=1,
    )
    gradle, name_count = re.subn(
        r"(?m)^(\s*versionName\s+)[\"'][^\"']+[\"']\s*$",
        lambda match: f'{match.group(1)}"{version_name}"',
        gradle,
        count=1,
    )
    if code_count != 1 or name_count != 1:
        raise SystemExit("Could not safely set Android version metadata in app/build.gradle.")
    gradle_file.write_text(gradle, encoding="utf-8")

    manifest = manifest_file.read_text(encoding="utf-8")
    permission = "android.permission.REQUEST_INSTALL_PACKAGES"
    if permission not in manifest:
        manifest, count = re.subn(
            r"(<manifest\b[^>]*>)",
            lambda match: match.group(1)
            + '\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
            manifest,
            count=1,
        )
        if count != 1:
            raise SystemExit("Could not safely add the APK installation permission.")
        manifest_file.write_text(manifest, encoding="utf-8")


if __name__ == "__main__":
    main()
