#!/usr/bin/env python3
"""Set the Android version and declare the user-approved APK install permission."""

from __future__ import annotations

import os
import re
from pathlib import Path


def main() -> None:
    version_name = os.environ.get("VITE_APP_VERSION", "").strip()
    version_code = os.environ.get("ANDROID_VERSION_CODE", "").strip()

    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", version_name):
        raise SystemExit("VITE_APP_VERSION must be a valid semantic version.")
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

    # Use one persistent keystore for every CI build. This keeps the APK
    # certificate stable so Android can install updates over the previous build.
    keystore_path = os.environ.get("ANDROID_KEYSTORE_PATH", "").strip()
    key_alias = os.environ.get("ANDROID_KEY_ALIAS", "").strip()
    keystore_password = os.environ.get("ANDROID_KEYSTORE_PASSWORD", "")
    key_password = os.environ.get("ANDROID_KEY_PASSWORD", "")
    if not all((keystore_path, key_alias, keystore_password, key_password)):
        raise SystemExit("Stable Android signing is required. Configure the four ANDROID_* signing secrets.")

    signing_block = f"""
// Stable CI signing: keep the corresponding GitHub Actions secrets unchanged.
android {{
    signingConfigs {{
        stable {{
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }}
    }}
    buildTypes.configureEach {{
        signingConfig signingConfigs.stable
    }}
}}
"""
    if "signingConfigs {\n        stable {" not in gradle:
        gradle = gradle.rstrip() + "\n\n" + signing_block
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
