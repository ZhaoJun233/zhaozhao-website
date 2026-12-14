import { Marked } from "marked";
import { taxonomySlug } from "../slug";

const MARKDOWN_IMAGE_PATTERN = /!\[([^\]]*)\]\((<?)([^\s)>]+)(>?)(\s+['"][^'"]*['"])?\)/g;
const WIKI_IMAGE_PATTERN = /!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]/g;

export function isRelativeAssetPath(url: string): boolean {
  const trimmed = url.trim();
  return Boolean(trimmed) && !/^(?:\/|https?:\/\/|data:|mailto:|#)/i.test(trimmed);
}

export function extractAssetBasename(rawPath: string): string {
  const withoutQuery = rawPath.trim().split(/[?#]/, 1)[0] ?? "";
  const normalized = withoutQuery.replaceAll("\\", "/").replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  const segment = index >= 0 ? normalized.slice(index + 1) : normalized;
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    return segment.toLowerCase();
  }
}

export function findRelativeImagesInMarkdown(body: string): string[] {
  const images: string[] = [];
  const seen = new Set<string>();
  const record = (rawPath: string | undefined) => {
    const url = rawPath?.trim();
    if (!url || !isRelativeAssetPath(url) || seen.has(url)) return;
    seen.add(url);
    images.push(url);
  };

  for (const match of body.matchAll(MARKDOWN_IMAGE_PATTERN)) {
    record(match[3]);
  }
  for (const match of body.matchAll(WIKI_IMAGE_PATTERN)) {
    record(match[1]);
  }
  return images;
}

export function matchFilesToRelativeImages(
  relativePaths: string[],
  files: ReadonlyArray<{ name: string; webkitRelativePath?: string }>,
): {
  matched: Array<{ fileIndex: number; paths: string[] }>;
  unmatchedPaths: string[];
} {
  const matchedByFile = new Map<number, string[]>();
  const unmatchedPaths: string[] = [];

  for (const rawPath of relativePaths) {
    const cleanPath = rawPath
      .trim()
      .replaceAll("\\", "/")
      .replace(/^\.\/+/, "")
      .replace(/^(\.\.\/)+/, "")
      .toLowerCase();
    const targetBase = extractAssetBasename(rawPath);

    let chosenIndex = -1;
    for (const [index, file] of files.entries()) {
      const rel = (file.webkitRelativePath ?? "").replaceAll("\\", "/").toLowerCase();
      if (rel && cleanPath && (rel === cleanPath || rel.endsWith(`/${cleanPath}`))) {
        chosenIndex = index;
        break;
      }
    }
    if (chosenIndex < 0) {
      chosenIndex = files.findIndex((file) => extractAssetBasename(file.name) === targetBase);
    }

    if (chosenIndex >= 0) {
      const existing = matchedByFile.get(chosenIndex) ?? [];
      existing.push(rawPath);
      matchedByFile.set(chosenIndex, existing);
    } else {
      unmatchedPaths.push(rawPath);
    }
  }

  return {
    matched: [...matchedByFile.entries()].map(([fileIndex, paths]) => ({ fileIndex, paths })),
    unmatchedPaths,
  };
}

export function replaceRelativeMarkdownImages(
  body: string,
  replacements: ReadonlyMap<string, string>,
): { body: string; replacedCount: number; remaining: string[] } {
  if (replacements.size === 0) {
    return { body, replacedCount: 0, remaining: findRelativeImagesInMarkdown(body) };
  }

  const byBasename = new Map<string, string>();
  for (const [key, url] of replacements) {
    byBasename.set(extractAssetBasename(key), url);
  }

  const resolveReplacement = (rawPath: string): string | undefined =>
    replacements.get(rawPath) ??
    replacements.get(rawPath.trim()) ??
    byBasename.get(extractAssetBasename(rawPath));

  let replacedCount = 0;

  let next = body.replace(
    MARKDOWN_IMAGE_PATTERN,
    (full, alt: string, open: string, rawPath: string, close: string, title = "") => {
      if (!isRelativeAssetPath(rawPath)) return full;
      const replacement = resolveReplacement(rawPath);
      if (!replacement) return full;
      replacedCount += 1;
      const safeAlt = alt || extractAssetBasename(rawPath).replace(/\.[^.]+$/, "");
      return `![${safeAlt}](${open}${replacement}${close}${title})`;
    },
  );

  next = next.replace(WIKI_IMAGE_PATTERN, (full, rawPath: string, rawAlt?: string) => {
    if (!isRelativeAssetPath(rawPath)) return full;
    const replacement = resolveReplacement(rawPath);
    if (!replacement) return full;
    replacedCount += 1;
    const alt = (rawAlt ?? "").trim() || extractAssetBasename(rawPath).replace(/\.[^.]+$/, "");
    return `![${alt}](${replacement})`;
  });

  return {
    body: next,
    replacedCount,
    remaining: findRelativeImagesInMarkdown(next),
  };
}

export function extractFirstHeading(markdown: string): string | undefined {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, "");
  const match = withoutFences.match(/^\s*#\s+(.+?)\s*#*$/m);
  return match?.[1]?.trim() || undefined;
}

export function extractPlainTextSummary(markdown: string, maxLength = 120): string {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/!\[\[[^\]]+\]\]/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function normalizeAutoSlug(raw: string, fallbackToken: string, now = new Date()): string {
  const generated = taxonomySlug(raw)
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(generated)) return generated;

  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const seed = fallbackToken
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8);
  return `post-${year}${month}${day}-${seed || "draft"}`;
}

export function resolvePostSubmitDefaults(input: {
  slug: string;
  title: string;
  description: string;
  body: string;
  category: string;
  tags: string[];
  cover?: string;
  coverAlt?: string;
  draftToken: string;
  now?: Date;
}): {
  slug: string;
  description: string;
  tags: string[];
  coverAlt?: string;
} {
  const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug.trim())
    ? input.slug.trim()
    : normalizeAutoSlug(input.title, input.draftToken, input.now);
  const description =
    input.description.trim() || extractPlainTextSummary(input.body) || input.title.trim();
  const tags =
    input.tags.length > 0 ? input.tags : input.category.trim() ? [input.category.trim()] : [];
  const coverAlt = input.cover?.trim()
    ? input.coverAlt?.trim() || input.title.trim() || "文章封面"
    : undefined;
  return { slug, description, tags, ...(coverAlt ? { coverAlt } : {}) };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isSafePreviewHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (/^(?:\/|#)/.test(trimmed)) return true;
  try {
    const protocol = new URL(trimmed).protocol;
    return protocol === "http:" || protocol === "https:" || protocol === "mailto:";
  } catch {
    return false;
  }
}

function isSafePreviewImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const protocol = new URL(trimmed).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export function renderSafeMarkdownPreview(markdown: string): string {
  if (!markdown.trim()) {
    return '<p class="admin-post-preview__empty">还没有正文内容，切回「编辑」开始写作。</p>';
  }
  const renderer = new Marked({ async: false, gfm: true, breaks: true });
  renderer.use({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      link({ href, title, tokens }) {
        const label = this.parser.parseInline(tokens);
        if (!isSafePreviewHref(href)) return label;
        const safeHref = escapeHtml(href);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
      },
      image({ href, title, text }) {
        const alt = escapeHtml(text || "");
        if (!isSafePreviewImageSrc(href)) {
          return `<span class="admin-post-preview__broken-image">[待上传本地图片：${escapeHtml(href)}]</span>`;
        }
        const safeHref = escapeHtml(href);
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        return `<img src="${safeHref}" alt="${alt}"${titleAttr} loading="lazy" />`;
      },
    },
  });
  return renderer.parse(markdown) as string;
}

export function countMarkdownWords(markdown: string): { chars: number; minutes: number } {
  const text = extractPlainTextSummary(markdown, 1_000_000).replace(/\s+/g, "");
  const chars = text.length;
  return { chars, minutes: chars === 0 ? 0 : Math.max(1, Math.ceil(chars / 350)) };
}
