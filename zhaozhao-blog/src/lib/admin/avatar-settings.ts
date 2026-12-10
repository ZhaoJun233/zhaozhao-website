import type { ArticleImageCompressionResult } from "./article-image-compression";

export const avatarAcceptTypes = "image/jpeg,image/png,image/webp,image/gif";
export const maxAvatarBytes = 5 * 1024 * 1024;
const allowedAvatarMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function resolveSettingImageUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = trimmed.replaceAll("\\", "/");
  if (/^https?:\/\//i.test(normalized)) return normalized;
  if (normalized.startsWith("/media/")) return normalized;
  if (/^[a-z][a-z0-9+.-]*:/i.test(normalized)) return "";
  const marker = "/assets/";
  const index = normalized.lastIndexOf(marker);
  if (index >= 0) return `/media/${normalized.slice(index + marker.length)}`;
  const segments = normalized.split("/").filter(Boolean);
  const filename = segments.at(-1);
  if (!filename || filename === "." || filename === "..") return "";
  return `/media/uploads/${filename}`;
}

export function validateAvatarFile(file: File): string | undefined {
  if (!allowedAvatarMimeTypes.has(file.type.toLowerCase())) {
    return "图片格式必须是 JPEG、PNG、WebP 或 GIF。";
  }
  if (file.size === 0) return "图片文件是空的。";
  if (file.size > maxAvatarBytes) return "图片不能超过 5 MiB。";
  return undefined;
}

export function formatMediaSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

export function formatAvatarCompressionSummary({
  file,
  originalBytes,
  compressed,
  animationPreserved,
}: ArticleImageCompressionResult): string {
  if (animationPreserved) return "，动画已保留原格式";
  if (!compressed) return "";
  const savedPercent = Math.max(1, Math.round((1 - file.size / originalBytes) * 100));
  return `，无损压缩 ${formatMediaSize(originalBytes)} → ${formatMediaSize(file.size)}（减少 ${savedPercent}%）`;
}

export function shouldSyncSharedAvatar(
  currentAvatar: string | undefined,
  savedProfileAvatar: string | undefined,
): boolean {
  const next = currentAvatar?.trim() ?? "";
  if (!next) return false;
  return next !== (savedProfileAvatar?.trim() ?? "");
}
