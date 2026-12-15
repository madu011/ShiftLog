#!/usr/bin/env python3
"""Set Android version/signing and install ShiftLog's direct Downloads bridge."""

from __future__ import annotations

import os
import re
from pathlib import Path


DOWNLOADS_PLUGIN = r"""
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import java.io.OutputStream;
import java.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Downloads")
public class DownloadsPlugin extends Plugin {
    @PluginMethod
    public void saveFile(PluginCall call) {
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType");
        String base64Data = call.getString("base64Data");

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Direct Downloads saving requires Android 10 or newer.");
            return;
        }
        if (fileName == null || fileName.trim().isEmpty()
                || mimeType == null || mimeType.trim().isEmpty()
                || base64Data == null || base64Data.isEmpty()) {
            call.reject("A file name, MIME type and file data are required.");
            return;
        }

        Uri fileUri = null;
        try {
            byte[] bytes = Base64.getDecoder().decode(base64Data);
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(
                MediaStore.MediaColumns.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/ShiftLog"
            );
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            fileUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (fileUri == null) {
                throw new IllegalStateException("Android could not create the report file.");
            }

            try (OutputStream output = resolver.openOutputStream(fileUri, "w")) {
                if (output == null) {
                    throw new IllegalStateException("Android could not open the report file.");
                }
                output.write(bytes);
                output.flush();
            }

            ContentValues ready = new ContentValues();
            ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(fileUri, ready, null, null);

            JSObject result = new JSObject();
            result.put("uri", fileUri.toString());
            result.put("fileName", fileName);
            result.put("relativePath", "Download/ShiftLog");
            call.resolve(result);
        } catch (Exception error) {
            if (fileUri != null) {
                try {
                    getContext().getContentResolver().delete(fileUri, null, null);
                } catch (Exception ignored) {
                    // Preserve the original write error.
                }
            }
            call.reject("Could not save the report to Downloads: " + error.getMessage(), error);
        }
    }
}
"""


def install_downloads_plugin() -> None:
    java_root = Path("android/app/src/main/java")
    activities = list(java_root.rglob("MainActivity.java"))
    if len(activities) != 1:
        raise SystemExit(
            "Expected exactly one generated MainActivity.java, found "
            + str(len(activities))
        )

    activity_file = activities[0]
    activity = activity_file.read_text(encoding="utf-8")
    package_match = re.search(r"(?m)^package\s+([A-Za-z0-9_.]+)\s*;", activity)
    if not package_match:
        raise SystemExit("Could not determine the Android MainActivity package.")
    package_name = package_match.group(1)
    package_path = Path(*package_name.split("."))
    plugin_file = java_root / package_path / "DownloadsPlugin.java"
    plugin_file.parent.mkdir(parents=True, exist_ok=True)
    plugin_file.write_text(
        "package " + package_name + ";\n\n" + DOWNLOADS_PLUGIN.strip() + "\n",
        encoding="utf-8",
    )

    if "registerPlugin(DownloadsPlugin.class)" not in activity:
        activity = activity.replace(
            "import com.getcapacitor.BridgeActivity;",
            "import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;",
        )
        activity = re.sub(
            r"public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{\s*\}",
            """public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DownloadsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}""",
            activity,
            count=1,
        )
        if "registerPlugin(DownloadsPlugin.class)" not in activity:
            raise SystemExit("Could not safely register DownloadsPlugin in MainActivity.")
        activity_file.write_text(activity, encoding="utf-8")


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

    # Use one persistent keystore for every CI build.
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

    install_downloads_plugin()


if __name__ == "__main__":
    main()
