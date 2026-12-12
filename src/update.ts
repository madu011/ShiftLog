import { Capacitor } from "@capacitor/core";
import { FileTransfer } from "@capacitor/file-transfer";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { FileOpener } from "@capacitor-community/file-opener";

const RELEASES_API = "https://api.github.com/repos/madu011/ShiftLog/releases?per_page=30";
const APK_MIME_TYPE = "application/vnd.android.package-archive";
const APK_ASSET_NAME = "ShiftLog-debug.apk";

export const APP_VERSION = import.meta.env.VITE_APP_VERSION || "0.0.0";

export interface AppUpdate {
  tagName: string;
  name: string;
  body: string;
  publishedAt: string;
  assetUrl: string;
  assetSize: number;
  sha256: string;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
  content_type?: string;
  digest?: string | null;
}

interface GitHubRelease {
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: GitHubAsset[];
}

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[] | null;
}

function parseVersion(value: string): ParsedVersion | null {
  const match = value.trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : null,
  };
}

function compareVersions(leftValue: string, rightValue: string): number {
  const left = parseVersion(leftValue);
  const right = parseVersion(rightValue);
  if (!left || !right) return leftValue.localeCompare(rightValue);

  for (const key of ["major", "minor", "patch"] as const) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }

  if (!left.prerelease && !right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;

  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left.prerelease[index];
    const rightPart = right.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;

    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) return Number(leftPart) > Number(rightPart) ? 1 : -1;
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart > rightPart ? 1 : -1;
  }
  return 0;
}

export function isNewerAppVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

export async function checkLatestAppUpdate(): Promise<AppUpdate | null> {
  const response = await fetch(RELEASES_API, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 429
      ? "GitHub is temporarily limiting update checks. Please try again later."
      : `Update check failed (HTTP ${response.status}). Try again when your connection is available.`);
  }

  const releases = await response.json() as GitHubRelease[];
  if (!Array.isArray(releases)) throw new Error("GitHub returned an unexpected update response.");

  const candidates = releases
    .filter((release) => !release.draft && parseVersion(release.tag_name) !== null)
    .filter((release) => Array.isArray(release.assets)
      && release.assets.some((asset) => asset.name === APK_ASSET_NAME))
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name));

  const latest = candidates[0];
  if (!latest) return null;

  const asset = latest.assets.find((item) => item.name === APK_ASSET_NAME);
  if (!asset || !Number.isFinite(asset.size) || asset.size <= 0) {
    throw new Error("The latest release does not contain a valid Android APK.");
  }

  const downloadUrl = new URL(asset.browser_download_url);
  if (downloadUrl.protocol !== "https:"
    || downloadUrl.hostname !== "github.com"
    || !downloadUrl.pathname.startsWith("/madu011/ShiftLog/releases/download/")) {
    throw new Error("The APK download link did not pass the security check.");
  }

  const sha256 = typeof asset.digest === "string"
    ? asset.digest.replace(/^sha256:/i, "").toLowerCase()
    : "";
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error("This release does not provide a valid SHA-256 checksum. The APK was not downloaded.");
  }

  return {
    tagName: latest.tag_name,
    name: latest.name || latest.tag_name,
    body: latest.body || "",
    publishedAt: latest.published_at || "",
    assetUrl: asset.browser_download_url,
    assetSize: asset.size,
    sha256,
  };
}

export async function downloadAppUpdate(
  update: AppUpdate,
  onProgress: (percent: number) => void,
): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("APK updates can only be downloaded from the Android app.");
  }
  if (!crypto.subtle) {
    throw new Error("This device cannot verify the APK checksum, so the update was stopped.");
  }

  const safeTag = update.tagName.replace(/[^A-Za-z0-9._-]/g, "_");
  const fileName = `shiftlog-${safeTag}.apk`;

  try {
    await Filesystem.deleteFile({ path: fileName, directory: Directory.Cache });
  } catch {
    // No previous update file exists.
  }

  const destination = await Filesystem.getUri({
    path: fileName,
    directory: Directory.Cache,
  });

  const progressHandle = await FileTransfer.addListener("progress", (progress) => {
    if (progress.type !== "download") return;
    const total = progress.contentLength > 0 ? progress.contentLength : update.assetSize;
    const percent = total > 0 ? Math.floor((progress.bytes / total) * 100) : 0;
    onProgress(Math.max(0, Math.min(99, percent)));
  });

  try {
    await FileTransfer.downloadFile({
      url: update.assetUrl,
      path: destination.uri,
      progress: true,
    });
  } finally {
    await progressHandle.remove().catch(() => undefined);
  }

  try {
    const fileInfo = await Filesystem.stat({ path: fileName, directory: Directory.Cache });
    if (fileInfo.size !== update.assetSize) {
      throw new Error("The downloaded APK size does not match the published file. The update was rejected.");
    }

    const file = await Filesystem.readFile({ path: fileName, directory: Directory.Cache });
    if (typeof file.data !== "string") {
      throw new Error("The downloaded APK could not be read for verification.");
    }

    const binary = atob(file.data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);

    const digestBuffer = await crypto.subtle.digest("SHA-256", bytes);
    const actualDigest = Array.from(new Uint8Array(digestBuffer))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");

    if (actualDigest !== update.sha256) {
      throw new Error("The APK checksum did not match GitHub. The update was rejected.");
    }
    onProgress(100);
    return destination.uri;
  } catch (error) {
    await Filesystem.deleteFile({ path: fileName, directory: Directory.Cache }).catch(() => undefined);
    throw error;
  }
}

export async function installDownloadedUpdate(fileUri: string): Promise<void> {
  await FileOpener.open({
    filePath: fileUri,
    contentType: APK_MIME_TYPE,
    openWithDefault: true,
  });
}
