import { describe, expect, it } from "vitest";
import { formatAdminError, readAdminJsonResponse } from "../../src/lib/admin/http-client";
import {
  countMarkdownWords,
  extractFirstHeading,
  extractPlainTextSummary,
  findRelativeImagesInMarkdown,
  matchFilesToRelativeImages,
  normalizeAutoSlug,
  renderSafeMarkdownPreview,
  replaceRelativeMarkdownImages,
  resolvePostSubmitDefaults,
} from "../../src/lib/admin/post-authoring";

describe("admin post authoring helpers", () => {
  it("extracts headings and clean plain-text summaries from Markdown", () => {
    const markdown = [
      "# 写作体验重构",
      "",
      "这是一段包含 **加粗**、[链接](https://zhao233.xyz) 和 ![配图](./img/a.png) 的正文。",
      "",
      "```ts",
      "const ignored = true;",
      "```",
    ].join("\n");

    expect(extractFirstHeading(markdown)).toBe("写作体验重构");
    expect(extractPlainTextSummary(markdown, 60)).toBe(
      "写作体验重构 这是一段包含 加粗、链接 和 的正文。",
    );
    expect(countMarkdownWords(markdown).chars).toBeGreaterThan(15);
  });

  it("generates safe automatic slugs and fallback submission defaults", () => {
    const now = new Date("2026-12-14T08:00:00.000Z");
    expect(normalizeAutoSlug("Hello Astro 7", "abcdef12", now)).toBe("hello-astro-7");
    expect(normalizeAutoSlug("纯中文标题", "abcdef12-3456", now)).toBe("post-20261214-abcdef12");

    expect(
      resolvePostSubmitDefaults({
        slug: "",
        title: "随手记",
        description: "",
        body: "今天把后台编辑流程简化了。",
        category: "生活",
        tags: [],
        cover: "/media/uploads/2026/12/a.webp/",
        coverAlt: "",
        draftToken: "11111111-1111-4111-8111-111111111111",
        now,
      }),
    ).toEqual({
      slug: "post-20261214-11111111",
      description: "今天把后台编辑流程简化了。",
      tags: ["生活"],
      coverAlt: "随手记",
    });
  });

  it("finds, matches, and replaces standard and Obsidian relative images", () => {
    const body = [
      "![第一张](./images/hero.png)",
      "![[sub/diagram.webp|架构图]]",
      "![外链](https://cdn.example/keep.png)",
    ].join("\n");

    const relative = findRelativeImagesInMarkdown(body);
    expect(relative).toEqual(["./images/hero.png", "sub/diagram.webp"]);

    const matched = matchFilesToRelativeImages(relative, [
      { name: "HERO.PNG" },
      { name: "diagram.webp", webkitRelativePath: "notes/sub/diagram.webp" },
      { name: "unrelated.png" },
    ]);
    expect(matched).toEqual({
      matched: [
        { fileIndex: 0, paths: ["./images/hero.png"] },
        { fileIndex: 1, paths: ["sub/diagram.webp"] },
      ],
      unmatchedPaths: [],
    });

    const replaced = replaceRelativeMarkdownImages(
      body,
      new Map([
        ["./images/hero.png", "/media/uploads/2026/12/hero.webp/"],
        ["sub/diagram.webp", "/media/uploads/2026/12/diagram.webp/"],
      ]),
    );
    expect(replaced.replacedCount).toBe(2);
    expect(replaced.remaining).toEqual([]);
    expect(replaced.body).toContain("![第一张](/media/uploads/2026/12/hero.webp/)");
    expect(replaced.body).toContain("![架构图](/media/uploads/2026/12/diagram.webp/)");
    expect(replaced.body).toContain("![外链](https://cdn.example/keep.png)");
  });

  it("renders safe Markdown preview HTML without executing raw HTML or unsafe URLs", () => {
    const html = renderSafeMarkdownPreview(
      [
        "## 预览标题",
        '<script>alert("xss")</script>',
        "[危险链接](javascript:alert(1))",
        "[安全链接](https://zhao233.xyz)",
        "![本地图](./local.png)",
        "![线上图](/media/uploads/2026/12/a.webp/)",
      ].join("\n\n"),
    );

    expect(html).toContain("<h2>预览标题</h2>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://zhao233.xyz"');
    expect(html).toContain("待上传本地图片：./local.png");
    expect(html).toContain('src="/media/uploads/2026/12/a.webp/"');
  });

  it("handles empty or non-JSON HTTP responses without throwing", async () => {
    const empty500 = new Response("", { status: 500 });
    const parsed500 = await readAdminJsonResponse(empty500, "登录失败");
    expect(formatAdminError(parsed500, "登录失败")).toBe("登录失败（HTTP 500）");

    const html502 = new Response("<html>Bad Gateway</html>", { status: 502 });
    const parsed502 = await readAdminJsonResponse(html502, "保存失败");
    expect(formatAdminError(parsed502, "保存失败")).toBe("保存失败（HTTP 502）");

    const valid = new Response(JSON.stringify({ data: { ok: true } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    await expect(readAdminJsonResponse<{ ok: boolean }>(valid, "失败")).resolves.toEqual({
      data: { ok: true },
    });
  });
});
