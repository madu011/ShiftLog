#!/usr/bin/env python3
"""Generate all native Android launcher and splash resources for ShiftLog."""
from __future__ import annotations

from io import BytesIO
from pathlib import Path
import xml.etree.ElementTree as ET

import cairosvg
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SVG = ROOT / "resources" / "shiftlog-icon.svg"
ANDROID = ROOT / "android" / "app" / "src" / "main"
RES = ANDROID / "res"
ANDROID_NS = "http://schemas.android.com/apk/res/android"
ET.register_namespace("android", ANDROID_NS)

def render_svg(size: int) -> Image.Image:
    png = cairosvg.svg2png(url=str(SVG), output_width=size, output_height=size)
    return Image.open(BytesIO(png)).convert("RGBA")

def centered_art(size: int, max_ratio: float) -> Image.Image:
    source = render_svg(1024)
    bbox = source.getchannel("A").getbbox()
    if bbox:
        source = source.crop(bbox)
    source.thumbnail((int(size * max_ratio), int(size * max_ratio)), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(source, ((size-source.width)//2, (size-source.height)//2))
    return canvas

def save_png(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG", optimize=True)

def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")

def main() -> None:
    if not SVG.exists():
        raise SystemExit(f"Missing icon source: {SVG}")
    if not ANDROID.exists():
        raise SystemExit("Android project is missing. Run 'npx cap add android' first.")

    # Adaptive foregrounds are padded to keep the artwork inside Android's safe mask zone.
    for density, px in [("mdpi",108),("hdpi",162),("xhdpi",216),("xxhdpi",324),("xxxhdpi",432)]:
        save_png(centered_art(px, 0.64), RES / f"drawable-{density}" / "shiftlog_icon_foreground.png")

    # Legacy launcher icons for older Android launchers and fallback rendering.
    background = (9, 11, 22, 255)
    for density, px in [("mdpi",48),("hdpi",72),("xhdpi",96),("xxhdpi",144),("xxxhdpi",192)]:
        art = centered_art(px, 0.88)
        icon = Image.new("RGBA", (px, px), background)
        icon.alpha_composite(art)
        save_png(icon, RES / f"mipmap-{density}" / "ic_launcher.png")
        save_png(icon, RES / f"mipmap-{density}" / "ic_launcher_round.png")

    # Android 13+ adaptive launcher definitions.
    adaptive = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/shiftlog_icon_background"/>
    <foreground android:drawable="@drawable/shiftlog_icon_foreground"/>
</adaptive-icon>
'''
    write_text(RES / "mipmap-anydpi-v26" / "ic_launcher.xml", adaptive)
    write_text(RES / "mipmap-anydpi-v26" / "ic_launcher_round.xml", adaptive)

    write_text(RES / "values" / "shiftlog_colors.xml", '''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="shiftlog_icon_background">#090B16</color>
    <color name="shiftlog_splash_background">#090A0F</color>
</resources>
''')

    # Keep the splash artwork separate from launcher masking.
    save_png(centered_art(640, 0.78), RES / "drawable-nodpi" / "shiftlog_splash_logo.png")
    write_text(RES / "drawable" / "shiftlog_launch_splash.xml", '''<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/shiftlog_splash_background"/>
    <item>
        <bitmap android:src="@drawable/shiftlog_splash_logo" android:gravity="center"/>
    </item>
</layer-list>
''')

    # Set the generated splash drawable on the native launch theme.
    styles_file = RES / "values" / "styles.xml"
    if styles_file.exists():
        tree = ET.parse(styles_file)
        root = tree.getroot()
    else:
        root = ET.Element("resources")
        tree = ET.ElementTree(root)
    launch = next((node for node in root.findall("style")
                   if node.attrib.get("name") == "AppTheme.NoActionBarLaunch"), None)
    if launch is None:
        launch = ET.SubElement(root, "style", {"name":"AppTheme.NoActionBarLaunch", "parent":"Theme.SplashScreen"})
    values = {
        "android:windowBackground": "@drawable/shiftlog_launch_splash",
        "android:windowSplashScreenBackground": "@color/shiftlog_splash_background",
        "android:windowSplashScreenAnimatedIcon": "@drawable/shiftlog_splash_logo",
        "android:postSplashScreenTheme": "@style/AppTheme.NoActionBar",
    }
    for name, value in values.items():
        item = next((n for n in launch.findall("item") if n.attrib.get("name") == name), None)
        if item is None:
            item = ET.SubElement(launch, "item", {"name": name})
        item.text = value
    styles_file.parent.mkdir(parents=True, exist_ok=True)
    tree.write(styles_file, encoding="utf-8", xml_declaration=True)

    # Tell Android to use the same branded icon for square and round launcher slots.
    manifest_file = ANDROID / "AndroidManifest.xml"
    manifest = ET.parse(manifest_file)
    app = manifest.getroot().find("application")
    if app is None:
        raise SystemExit("AndroidManifest.xml has no application element.")
    app.set(f"{{{ANDROID_NS}}}icon", "@mipmap/ic_launcher")
    app.set(f"{{{ANDROID_NS}}}roundIcon", "@mipmap/ic_launcher_round")
    app.set(f"{{{ANDROID_NS}}}label", "@string/app_name")
    manifest.write(manifest_file, encoding="utf-8", xml_declaration=True)

    # Keep the app title consistent in launcher and system app settings.
    strings = RES / "values" / "strings.xml"
    if strings.exists():
        stree = ET.parse(strings)
        sroot = stree.getroot()
    else:
        sroot = ET.Element("resources")
        stree = ET.ElementTree(sroot)
    app_name = next((n for n in sroot.findall("string") if n.attrib.get("name") == "app_name"), None)
    if app_name is None:
        app_name = ET.SubElement(sroot, "string", {"name":"app_name"})
    app_name.text = "ShiftLog"
    stree.write(strings, encoding="utf-8", xml_declaration=True)

    print("ShiftLog launcher icons, adaptive icons and splash resources generated successfully.")

if __name__ == "__main__":
    main()
