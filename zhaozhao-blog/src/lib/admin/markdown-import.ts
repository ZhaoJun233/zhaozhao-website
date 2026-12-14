import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import { z } from "astro/zod";
import matter from "gray-matter";
import { AdminHttpError } from "./http";
import {
  extractFirstHeading,
  extractPlainTextSummary,
  findRelativeImagesInMarkdown,
  isRelativeAssetPath,
  normalizeAutoSlug,
} from "./post-authoring";

export const maxMarkdownImportBytes = 2 * 1024 * 1024;

export interface MarkdownImportedPost {
  slug: string;
  title: string;
  description: string;
  body: string;
  publishedAt: string;
  updatedAt?: string;
  draft: boolean;
  category: string;
  tags: string[];
  cover?: string;
  coverAlt?: string;
  featured: boolean;
  series?: string;
  canonicalUrl?: string;
}

const dateText = z.union([z.string(), z.date()]).transform((value, context) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    context.addIssue({ code: "custom", message: "日期格式不正确。" });
    return z.NEVER;
  }
  return date.toISOString();
});

const httpUrl = z
  .string()
  .trim()
  .refine((value) => {
    try {
      return /^https?:$/.test(new URL(value).protocol);
    } catch {
      return false;
    }
  }, "链接必须以 http:// 或 https:// 开头，并填写完整地址。");

const importPostSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug 只能包含小写字母、数字和连字符。"),
  title: z.string().trim().min(1),
  description: z.string().trim(),
  body: z.string(),
  publishedAt: dateText,
  updatedAt: dateText.optional(),
  draft: z.boolean().default(true),
  category: z.string().trim(),
  tags: z.array(z.string().trim().min(1)).max(8),
  cover: z.string().trim().min(1).optional(),
  coverAlt: z.string().trim().min(1).optional(),
  featured: z.boolean().default(false),
  series: z.string().trim().min(1).optional(),
  canonicalUrl: httpUrl.optional(),
});

export function findRelativeMarkdownImages(body: string): string[] {
  return findRelativeImagesInMarkdown(body);
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  return String(value).trim() || undefined;
}

function boolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string" && ["true", "false"].includes(value.toLowerCase())) {
    return value.toLowerCase() === "true";
  }
  return fallback;
}

function tags(value: unknown): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，\n]/)
      : [];
  return items
    .map(text)
    .filter((item): item is string => Boolean(item))
    .slice(0, 8);
}

export function parseMarkdownPostImport(
  filename: string,
  source: string,
  now: Date = new Date(),
): MarkdownImportedPost {
  const extension = extname(filename).toLowerCase();
  if (![".md", ".markdown"].includes(extension)) {
    throw new AdminHttpError(415, "只支持 .md 或 .markdown 文件。");
  }
  if (new TextEncoder().encode(source).byteLength > maxMarkdownImportBytes) {
    throw new AdminHttpError(413, "Markdown 文件不能超过 2 MiB。");
  }

  const parsed = matter(source);
  const data = parsed.data as Record<string, unknown>;
  const fileBase = basename(filename, extension).trim();
  const fallbackHash = createHash("sha256")
    .update(`${filename}\n${source.slice(0, 512)}`, "utf8")
    .digest("hex")
    .slice(0, 8);
  const rawSlug = text(data.slug) ?? fileBase;
  const normalizedSlug = normalizeAutoSlug(rawSlug, fallbackHash, now);
  const title =
    text(data.title) ?? extractFirstHeading(parsed.content) ?? (fileBase || "未命名文章");
  const description =
    text(data.description) ?? text(data.summary) ?? extractPlainTextSummary(parsed.content) ?? "";
  const categoryValue = Array.isArray(data.category) ? data.category[0] : data.category;
  const rawCover = text(data.cover ?? data.image ?? data.heroImage);
  const validCover = rawCover && !isRelativeAssetPath(rawCover) ? rawCover : undefined;
  const rawCoverAlt = text(data.coverAlt ?? data.imageAlt ?? data.heroImageAlt);
  const coverAlt = validCover ? (rawCoverAlt ?? title) : undefined;

  return importPostSchema.parse({
    slug: normalizedSlug,
    title,
    description,
    body: parsed.content,
    publishedAt: data.publishedAt ?? data.date ?? data.pubDate ?? now,
    ...((data.updatedAt ?? data.updated ?? data.lastmod)
      ? { updatedAt: data.updatedAt ?? data.updated ?? data.lastmod }
      : {}),
    draft: boolean(data.draft, true),
    category: text(categoryValue) ?? "",
    tags: tags(data.tags),
    ...(validCover ? { cover: validCover } : {}),
    ...(coverAlt ? { coverAlt } : {}),
    featured: boolean(data.featured, false),
    ...(text(data.series) ? { series: text(data.series) } : {}),
    ...(text(data.canonicalUrl ?? data.canonical)
      ? { canonicalUrl: text(data.canonicalUrl ?? data.canonical) }
      : {}),
  });
}

export function buildMarkdownImportPreview(
  filename: string,
  source: string,
  now: Date = new Date(),
): { post: MarkdownImportedPost; relativeImages: string[] } {
  const post = parseMarkdownPostImport(filename, source, now);
  const parsed = matter(source);
  const data = parsed.data as Record<string, unknown>;
  const rawCover = text(data.cover ?? data.image ?? data.heroImage);
  const relativeImages = findRelativeMarkdownImages(post.body);
  if (rawCover && isRelativeAssetPath(rawCover) && !relativeImages.includes(rawCover)) {
    relativeImages.unshift(rawCover);
  }
  return { post, relativeImages };
}
