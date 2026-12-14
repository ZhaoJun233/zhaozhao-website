import {
  type APIRequestContext,
  expect,
  type Page,
  type Route,
  type TestInfo,
  test,
} from "@playwright/test";

async function loginAsAdministrator(page: Page) {
  await page.goto("/admin/");
  await expect(page).toHaveURL(/\/admin\/login\/$/);
  await page.getByLabel("管理员密码").fill("233zhao-local-admin");
  await page.getByRole("button", { name: "进入后台" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "后台概览" })).toBeVisible();
}

async function openPostAdvancedSettings(page: Page) {
  const advanced = page.locator("[data-post-advanced]");
  if ((await advanced.getAttribute("open")) === null) {
    await advanced.locator("summary").click();
  }
}

async function startNewPost(page: Page) {
  await page.getByRole("button", { name: "新建文章" }).click();
  await expect(page.getByLabel("标题")).toBeFocused();
}

function postRowBySlug(page: Page, slug: string) {
  return page.locator("tr").filter({ hasText: `/${slug}/` });
}

async function waitForMediaStatus(
  request: APIRequestContext,
  url: string,
  status: number,
  timeout = 60_000,
): Promise<boolean> {
  const deadline = Date.now() + timeout;
  do {
    const separator = url.includes("?") ? "&" : "?";
    const response = await request.get(`${url}${separator}cleanup=${Date.now()}`);
    if (response.status() === status) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  return false;
}

async function cleanupPostsBySlug(page: Page, slugs: string[], warnings: string[]) {
  try {
    const response = await page.request.get("/api/admin/posts/");
    if (response.ok()) {
      const result = (await response.json()) as { data?: Array<{ id: string; slug: string }> };
      const targets = (result.data ?? []).filter(({ slug }) => slugs.includes(slug));
      for (const { id, slug } of targets) {
        const deletion = await page.request.delete(`/api/admin/posts/${id}/`);
        if (!deletion.ok()) warnings.push(`删除残留文章 ${slug} 返回 ${deletion.status()}。`);
      }
    } else {
      warnings.push(`读取残留文章返回 ${response.status()}。`);
    }
  } catch (error) {
    warnings.push(`读取或删除残留文章失败：${String(error)}`);
  }
}

async function cleanupArticleImageFixtures(
  page: Page,
  slugs: string[],
  draftTokens: string[],
  mediaUrls: string[],
  testInfo: TestInfo,
) {
  const warnings: string[] = [];
  await cleanupPostsBySlug(page, slugs, warnings);

  for (const token of new Set(draftTokens.filter(Boolean))) {
    try {
      const response = await page.request.delete(`/api/admin/post-assets/drafts/${token}/`);
      if (!response.ok()) warnings.push(`清理草稿 ${token} 返回 ${response.status()}。`);
    } catch (error) {
      warnings.push(`清理草稿 ${token} 失败：${String(error)}`);
    }
  }

  const cleanupResults = await Promise.all(
    [...new Set(mediaUrls.filter(Boolean))].map(async (url) => {
      try {
        return await waitForMediaStatus(page.request, url, 404);
      } catch (error) {
        warnings.push(`检查媒体清理 ${url} 失败：${String(error)}`);
        return false;
      }
    }),
  );
  if (cleanupResults.some((cleaned) => !cleaned))
    warnings.push("部分媒体对象在清理等待窗口后仍可访问。");

  if (warnings.length > 0) {
    await testInfo.attach("article-image-cleanup-warnings", {
      body: warnings.join("\n"),
      contentType: "text/plain",
    });
  }
}

test("administrator manages friends and moderates guestbook messages", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  const unique = `${Date.now()}-${testInfo.retry}-${Math.random().toString(36).slice(2, 10)}`;
  const friendName = `端到端友链-${unique}`;
  const visitorName = `留言访客-${unique}`;
  const importedSlug = `e2e-markdown-${unique}`;
  const importedTitle = `端到端 Markdown 导入 ${importedSlug}`;

  try {
    await loginAsAdministrator(page);
    await expect(page.getByRole("link", { name: "留言", exact: true })).toBeVisible();

    await page.goto("/admin/posts/");
    await page.locator("[data-import-post-file]").setInputFiles({
      name: `${importedSlug}.md`,
      mimeType: "text/markdown",
      buffer: Buffer.from(`---
title: ${importedTitle}
description: 验证后台能够直接导入 Markdown 文件。
publishedAt: 2026-07-16
category: 开发
tags: 测试, Markdown
---
导入正文。
`),
    });
    await expect(page.getByLabel("标题")).toHaveValue(importedTitle);
    await expect(page.locator("[data-post-slug-preview]")).toHaveText(`/posts/${importedSlug}/`);
    await openPostAdvancedSettings(page);
    await expect(page.getByLabel("Slug")).toHaveValue(importedSlug);
    await expect(page.getByLabel("摘要（可选）")).toHaveValue(
      "验证后台能够直接导入 Markdown 文件。",
    );
    await expect(page.getByRole("textbox", { name: "Markdown 正文" })).toHaveValue(/导入正文。/);
    await expect(page.getByLabel("保存为草稿")).toBeChecked();
    await page.getByRole("button", { name: "保存文章" }).click();
    const importedRow = postRowBySlug(page, importedSlug);
    await expect(importedRow).toContainText(importedTitle);
    await expect(importedRow.getByText("草稿", { exact: true })).toBeVisible();
    await importedRow.getByRole("button", { name: /删除/ }).click();
    await page.locator("[data-post-delete-dialog] [data-confirm-post-delete]").click();
    await expect(importedRow).toHaveCount(0);

    await page.goto("/admin/friends/");
    await page.getByLabel("站点名称").fill(friendName);
    await page.getByLabel("网址").fill("https://e2e-friend.example/");
    await page.getByLabel("介绍").fill("用于验证数据库友链管理。");
    await page.getByLabel("兴趣标签").fill("测试, 博客");
    await page.getByLabel("在前台展示").uncheck();
    await page.getByRole("button", { name: /保存友链/ }).click();
    await expect(page.getByText(friendName, { exact: true })).toBeVisible();

    const friendRow = page.locator("tr").filter({ hasText: friendName });
    page.once("dialog", (dialog) => dialog.accept());
    await friendRow.getByRole("button", { name: /删除/ }).click();
    await expect(page.getByText(friendName, { exact: true })).toHaveCount(0);

    await page.goto("/guestbook/");
    await page.getByLabel("昵称 *").fill(visitorName);
    await page.getByLabel("邮箱").fill("e2e@example.com");
    await page.getByLabel("留言 *").fill("这是一条端到端数据库留言。");
    const submitted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && response.url().endsWith("/api/messages/"),
    );
    await page.getByRole("button", { name: /提交留言/ }).click();
    expect((await submitted).status()).toBe(202);
    await expect(page.locator("[data-guestbook-status]")).toContainText("留言已提交");

    await page.goto("/admin/messages/");
    const messageRow = page.locator("tr").filter({ hasText: visitorName });
    await expect(messageRow).toBeVisible();
    await messageRow.getByRole("button", { name: "公开" }).click();
    await expect(
      page.locator("tr").filter({ hasText: visitorName }).getByText("已公开"),
    ).toBeVisible();

    await page.goto("/guestbook/");
    const publicMessage = page.locator(".guestbook-messages li").filter({ hasText: visitorName });
    await expect(publicMessage.getByText(visitorName, { exact: true })).toBeVisible();
    await expect(
      publicMessage.getByText("这是一条端到端数据库留言。", { exact: true }),
    ).toBeVisible();

    await page.goto("/admin/messages/");
    const publishedRow = page.locator("tr").filter({ hasText: visitorName });
    page.once("dialog", (dialog) => dialog.accept());
    await publishedRow.getByRole("button", { name: "删除" }).click();
    await expect(page.getByText(visitorName, { exact: true })).toHaveCount(0);
  } finally {
    const warnings: string[] = [];
    await cleanupPostsBySlug(page, [importedSlug], warnings);
    if (warnings.length > 0) {
      await testInfo.attach("markdown-import-cleanup-warnings", {
        body: warnings.join("\n"),
        contentType: "text/plain",
      });
    }
  }
});

test("administrator manages music tracks", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  test.setTimeout(180_000);
  const unique = `${Date.now()}${testInfo.retry}`;
  const firstTitle = `海边选曲-${unique}`;
  const secondTitle = `夜色选曲-${unique}`;
  const songIds = [`${unique}1`, `${unique}2`];

  try {
    await loginAsAdministrator(page);
    await page.getByRole("link", { name: "页面内容", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "页面内容" })).toBeVisible();
    const homepageSettings = page.getByRole("button", { name: "首页天气与音乐" });
    await expect(homepageSettings).toBeVisible();
    await homepageSettings.click();
    await expect(page.locator("[data-setting-editor]")).toHaveAttribute(
      "data-setting-key",
      "now_page",
    );
    await expect(page.locator("#home-weather-music")).toBeVisible();

    await page.getByRole("button", { name: "新增歌曲" }).click();
    await page.getByLabel("歌曲名称").fill(firstTitle);
    await page.getByLabel("歌手").fill("测试歌手 A");
    await page.getByLabel("网易云歌曲 ID").fill(songIds[0]);
    await page.getByLabel("推荐语").fill("适合海风轻轻吹过的时候。");
    await page.getByRole("button", { name: "保存歌曲" }).click();
    await expect(page.getByText(firstTitle, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "新增歌曲" }).click();
    await page.getByLabel("歌曲名称").fill(secondTitle);
    await page.getByLabel("歌手").fill("测试歌手 B");
    await page.getByLabel("网易云歌曲 ID").fill(songIds[1]);
    await page.getByRole("button", { name: "保存歌曲" }).click();
    const secondRow = page.locator("tr").filter({ hasText: secondTitle });
    await expect(secondRow).toBeVisible();
    await secondRow.getByRole("button", { name: `上移 ${secondTitle}` }).click();
    await expect
      .poll(async () => {
        const titles = await page.locator("[data-music-row] [data-music-title]").allTextContents();
        return titles.indexOf(secondTitle) < titles.indexOf(firstTitle);
      })
      .toBe(true);

    const firstRow = page.locator("tr").filter({ hasText: firstTitle });
    await firstRow.getByRole("button", { name: `编辑 ${firstTitle}` }).click();
    await page.getByRole("button", { name: "新增歌曲" }).click();
    await expect(page.getByLabel("歌曲名称")).toHaveValue("");
    await expect(page.getByLabel("歌手")).toHaveValue("");
    await expect(page.getByLabel("网易云歌曲 ID")).toHaveValue("");
    await firstRow.getByRole("button", { name: `编辑 ${firstTitle}` }).click();
    await page.getByLabel("推荐语").fill("修改后的海边推荐语。");
    await page.getByLabel("在前台展示").uncheck();
    await page.getByRole("button", { name: "保存歌曲" }).click();
    await expect(
      page.locator("tr").filter({ hasText: firstTitle }).getByText("已停用"),
    ).toBeVisible();

    page.once("dialog", (dialog) => dialog.accept());
    await page
      .locator("tr")
      .filter({ hasText: secondTitle })
      .getByRole("button", { name: `删除 ${secondTitle}` })
      .click();
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .locator("tr")
      .filter({ hasText: firstTitle })
      .getByRole("button", { name: `删除 ${firstTitle}` })
      .click();
    await expect(page.getByText(firstTitle, { exact: true })).toHaveCount(0);
  } finally {
    try {
      const response = await page.request.get("/api/admin/music/");
      if (response.ok()) {
        const result = (await response.json()) as {
          data?: Array<{ id: string; neteaseSongId: string }>;
        };
        for (const track of (result.data ?? []).filter(({ neteaseSongId }) =>
          songIds.includes(neteaseSongId),
        )) {
          await page.request.delete(`/api/admin/music/${track.id}/`);
        }
      }
    } catch {
      // Best-effort cleanup is sufficient; test failures retain the original assertion.
    }
  }
});

test("music metadata fills managed fields and preserves manual track state", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "元数据写入流程只执行一次。");
  const originalTitle = `元数据原歌曲-${Date.now()}`;
  let trackId = "";
  let mode: "success" | "failure" = "success";
  let requestedBody: { neteaseSongId: string; draftToken: string } | undefined;

  await page.route("**/api/admin/music/metadata/", async (route) => {
    requestedBody = route.request().postDataJSON() as typeof requestedBody;
    if (mode === "failure") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "网易云歌曲信息暂时不可用。" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          title: "海阔天空",
          artist: "Beyond",
          coverAssetId: "33333333-3333-4333-8333-333333333333",
          coverUrl: "/media/uploads/2026/07/netease-cover.jpg/",
        },
      }),
    });
  });

  try {
    await loginAsAdministrator(page);
    const created = await page.request.post("/api/admin/music/", {
      data: {
        title: originalTitle,
        artist: "原歌手",
        neteaseSongId: "347230",
        note: "这句推荐语必须保留。",
        enabled: false,
      },
    });
    expect(created.ok()).toBe(true);
    trackId = ((await created.json()) as { data: { id: string } }).data.id;

    await page.getByRole("link", { name: "页面内容", exact: true }).click();
    const draftTokenInput = page.locator('input[name="draftToken"]');
    await expect(draftTokenInput).toHaveValue(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    await page
      .locator("tr")
      .filter({ hasText: originalTitle })
      .getByRole("button", { name: `编辑 ${originalTitle}` })
      .click();
    const draftToken = await draftTokenInput.inputValue();
    await page.getByRole("button", { name: "自动获取歌曲信息" }).click();

    await expect.poll(() => requestedBody).toEqual({ neteaseSongId: "347230", draftToken });
    await expect(page.getByLabel("歌曲名称")).toHaveValue("海阔天空");
    await expect(page.getByLabel("歌手")).toHaveValue("Beyond");
    await expect(page.getByLabel("推荐语")).toHaveValue("这句推荐语必须保留。");
    await expect(page.getByLabel("在前台展示")).not.toBeChecked();
    await expect(page.locator('input[name="id"]')).toHaveValue(trackId);
    await expect(page.locator('input[name="coverAssetId"]')).toHaveValue(
      "33333333-3333-4333-8333-333333333333",
    );
    await expect(page.locator("[data-music-cover-preview] img")).toHaveAttribute(
      "src",
      "/media/uploads/2026/07/netease-cover.jpg/",
    );
    await expect(page.locator("[data-music-metadata-status]")).toContainText("已获取");

    mode = "failure";
    await page.getByLabel("歌曲名称").fill("手动标题不应丢失");
    await page.getByLabel("歌手").fill("手动歌手不应丢失");
    await page.getByRole("button", { name: "自动获取歌曲信息" }).click();
    await expect(page.locator("[data-music-metadata-status]")).toHaveText(
      "网易云歌曲信息暂时不可用。",
    );
    await expect(page.getByLabel("歌曲名称")).toHaveValue("手动标题不应丢失");
    await expect(page.getByLabel("歌手")).toHaveValue("手动歌手不应丢失");
    await expect(page.getByLabel("推荐语")).toHaveValue("这句推荐语必须保留。");
    await expect(page.getByLabel("在前台展示")).not.toBeChecked();
    await expect(page.locator('input[name="id"]')).toHaveValue(trackId);
  } finally {
    if (trackId) {
      const origin = page.url().startsWith("http")
        ? new URL(page.url()).origin
        : "http://127.0.0.1:4322";
      await page.request.delete(`/api/admin/music/${trackId}/`, { headers: { origin } });
    }
  }
});

test("a delayed music metadata response cannot overwrite a new draft", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "元数据竞态只在桌面项目执行一次。");
  test.setTimeout(90_000);
  let releaseMetadata = () => {};
  const metadataGate = new Promise<void>((resolve) => {
    releaseMetadata = resolve;
  });
  const metadataRoute = async (route: Route) => {
    await metadataGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          title: "旧响应标题",
          artist: "旧响应歌手",
          coverAssetId: "44444444-4444-4444-8444-444444444444",
          coverUrl: "/media/uploads/2026/07/stale-cover.jpg/",
        },
      }),
    });
  };
  await page.route("**/api/admin/music/metadata/", metadataRoute);

  try {
    await loginAsAdministrator(page);
    await page.getByRole("link", { name: "页面内容", exact: true }).click();
    const title = page.getByLabel("歌曲名称");
    const artist = page.getByLabel("歌手");
    const songId = page.getByLabel("网易云歌曲 ID");
    const draftToken = page.locator('input[name="draftToken"]');
    await expect(draftToken).toHaveValue(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const oldDraftToken = await draftToken.inputValue();
    const cleanupStatuses: number[] = [];
    page.on("response", (response) => {
      if (
        response.request().method() === "DELETE" &&
        response.url().endsWith(`/api/admin/post-assets/drafts/${oldDraftToken}/`)
      )
        cleanupStatuses.push(response.status());
    });
    await songId.fill("347230");

    const metadataStarted = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/api/admin/music/metadata/"),
      { timeout: 15_000 },
    );
    await page.getByRole("button", { name: "自动获取歌曲信息" }).click();
    const metadataRequest = await metadataStarted;
    const metadataFinished = page.waitForResponse(
      (response) => response.request() === metadataRequest,
      { timeout: 60_000 },
    );

    await page.getByRole("button", { name: "新增歌曲" }).click();
    await expect(draftToken).not.toHaveValue(oldDraftToken);
    await expect.poll(() => cleanupStatuses).toEqual([200]);
    await title.fill("新歌曲");
    await artist.fill("新歌手");
    await songId.fill("987654321");

    releaseMetadata();
    const metadataResponse = await metadataFinished;
    expect(metadataResponse.ok()).toBe(true);
    await expect.poll(() => cleanupStatuses).toEqual([200, 200]);

    await expect(title).toHaveValue("新歌曲");
    await expect(artist).toHaveValue("新歌手");
    await expect(songId).toHaveValue("987654321");
    await expect(page.locator('input[name="coverAssetId"]')).toHaveValue("");
    await expect(page.locator("[data-music-cover-preview] img")).toBeHidden();
    await expect(page.locator("[data-music-metadata-status]")).toHaveText("");
  } finally {
    releaseMetadata();
    await page.unroute("**/api/admin/music/metadata/", metadataRoute);
  }
});

test("legacy music admin route redirects to page content", async ({ page }, testInfo) => {
  await loginAsAdministrator(page);
  await page.goto("/admin/music/");
  await expect(page).toHaveURL(/\/admin\/content\/#home-weather-music$/);
  await expect(page.locator("#home-weather-music")).toBeVisible();
  await expect(page.getByRole("link", { name: "音乐", exact: true })).toHaveCount(0);

  if (testInfo.project.name === "mobile-390") {
    const widths = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  }
});

test("administrator manages article images", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  test.setTimeout(240_000);
  const unique = `${Date.now()}-${testInfo.retry}-${Math.random().toString(36).slice(2, 10)}`;
  const slug = `article-images-${unique}`;
  const sharedSlug = `shared-article-images-${unique}`;
  const title = `文章图片端到端测试 ${slug}`;
  const sharedTitle = `共享文章图片端到端测试 ${sharedSlug}`;
  const coverAlt = `端到端测试封面 ${slug}`;
  const draftTokens: string[] = [];
  const mediaUrls: string[] = [];

  try {
    await loginAsAdministrator(page);
    await page.goto("/admin/posts/");
    await startNewPost(page);
    draftTokens.push(await page.locator('input[name="draftToken"]').inputValue());
    await page.getByLabel("标题").fill(title);
    await openPostAdvancedSettings(page);
    await page.getByLabel("Slug").fill(slug);
    await page.getByLabel("发布日期").fill("2026-07-17");
    await page.getByLabel("摘要（可选）").fill("验证封面、正文图片、共享引用与删除清理。");
    await page.getByLabel("分类").selectOption({ label: "开发" });
    await page.getByLabel("标签（可选）").fill("测试, 图片");
    const markdownBody = page.getByRole("textbox", { name: "Markdown 正文" });
    await markdownBody.fill("正文开始。\n");
    await page.locator("[data-post-cover-upload]").setInputFiles("tests/fixtures/post-cover.png");
    await page.getByLabel("封面说明（可选）").fill(coverAlt);
    await page.locator("[data-post-inline-upload]").setInputFiles("tests/fixtures/post-inline.png");
    await expect(markdownBody).toHaveValue(/!\[.*\]\(\/media\/uploads\//);
    const body = await markdownBody.inputValue();
    const inlineUrl = body.match(/\((\/media\/uploads\/[^)]+)\)/)?.[1];
    const coverUrl = await page.locator("[data-post-cover-preview] img").getAttribute("src");
    if (!inlineUrl || !coverUrl) throw new Error("文章图片 URL 未生成。");
    expect(coverUrl).toMatch(/\.webp\/$/);
    expect(inlineUrl).toMatch(/\.webp\/$/);
    mediaUrls.push(coverUrl, inlineUrl);
    await page.getByLabel("保存为草稿").uncheck();
    await page.getByLabel("首页精选").check();
    await page.getByRole("button", { name: "保存文章" }).click();
    const firstRow = postRowBySlug(page, slug);
    await expect(firstRow).toContainText(title);

    await page.goto("/");
    const homeCover = page.getByAltText(coverAlt);
    await expect(homeCover).toBeVisible();
    await expect(homeCover).toHaveCSS("object-fit", "cover");

    await page.goto(`/posts/${slug}/`);
    const articleCover = page.getByAltText(coverAlt);
    await expect(articleCover).toBeVisible();
    await expect(articleCover).toHaveCSS("object-fit", "contain");
    await expect(page.locator(`img[src^="${inlineUrl}"]`)).toBeVisible();
    const coverResponse = await request.get(`${coverUrl}?render=${Date.now()}`);
    const inlineResponse = await request.get(`${inlineUrl}?render=${Date.now()}`);
    expect(coverResponse.status()).toBe(200);
    expect(inlineResponse.status()).toBe(200);
    expect(coverResponse.headers()["content-type"]).toBe("image/webp");
    expect(inlineResponse.headers()["content-type"]).toBe("image/webp");
    expect((await coverResponse.body()).byteLength).toBeLessThan(90);
    expect((await inlineResponse.body()).byteLength).toBeLessThan(85);
    const legacyInlineUrl = inlineUrl.endsWith("/") ? inlineUrl.slice(0, -1) : inlineUrl;
    const legacyInlineResponse = await request.get(legacyInlineUrl, { maxRedirects: 0 });
    expect(legacyInlineResponse.status()).toBe(308);
    expect(legacyInlineResponse.headers().location).toMatch(/\/media\/uploads\/.+\/$/);

    await page.goto("/admin/posts/");
    await startNewPost(page);
    draftTokens.push(await page.locator('input[name="draftToken"]').inputValue());
    await page.getByLabel("标题").fill(sharedTitle);
    await openPostAdvancedSettings(page);
    await page.getByLabel("Slug").fill(sharedSlug);
    await page.getByLabel("发布日期").fill("2026-07-17");
    await page.getByLabel("摘要（可选）").fill("验证共享图片在删除其他文章后继续保留。");
    await page.getByLabel("分类").selectOption({ label: "开发" });
    await page.getByLabel("标签（可选）").fill("测试, 共享图片");
    await page.getByRole("textbox", { name: "Markdown 正文" }).fill(`![共享图片](${inlineUrl})`);
    await page.getByRole("button", { name: "保存文章" }).click();
    const sharedRow = postRowBySlug(page, sharedSlug);
    await expect(sharedRow).toContainText(sharedTitle);

    await firstRow.getByRole("button", { name: "删除" }).click();
    const deleteDialog = page.locator("[data-post-delete-dialog]");
    await expect(deleteDialog).toContainText("1 张共享图片会继续保留");
    await deleteDialog.locator("[data-confirm-post-delete]").click();
    await expect(firstRow).toHaveCount(0);

    await expect
      .poll(async () => (await request.get(`${coverUrl}?cleanup=${Date.now()}`)).status(), {
        timeout: 60_000,
      })
      .toBe(404);
    expect((await request.get(`${inlineUrl}?shared=${Date.now()}`)).status()).toBe(200);

    await sharedRow.getByRole("button", { name: "删除" }).click();
    await page.locator("[data-post-delete-dialog] [data-confirm-post-delete]").click();
    await expect(sharedRow).toHaveCount(0);
    await expect
      .poll(async () => (await request.get(`${inlineUrl}?cleanup=${Date.now()}`)).status(), {
        timeout: 60_000,
      })
      .toBe(404);
  } finally {
    await cleanupArticleImageFixtures(page, [slug, sharedSlug], draftTokens, mediaUrls, testInfo);
  }
});

test("article editor stays operable without horizontal overflow", async ({ page }) => {
  await loginAsAdministrator(page);
  await page.goto("/admin/posts/");
  await startNewPost(page);

  const title = page.getByLabel("标题");
  const markdownBody = page.getByRole("textbox", { name: "Markdown 正文" });
  await title.fill("响应式编辑器检查");
  await markdownBody.fill("响应式 smoke 不保存文章，也不重复图片生命周期。\n");
  await expect(title).toHaveValue("响应式编辑器检查");
  await expect(markdownBody).toHaveValue(/响应式 smoke/);

  for (const button of [
    page.locator("[data-post-cover-browse]"),
    page.locator("[data-post-inline-browse]"),
  ]) {
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    const fileChooserPromise = page.waitForEvent("filechooser");
    await button.click();
    await (await fileChooserPromise).setFiles([]);
  }

  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const documentWidth = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(documentWidth.clientWidth).toBe(viewport!.width);
  expect(documentWidth.scrollWidth).toBeLessThanOrEqual(documentWidth.clientWidth);
});

test("published article shows its configured source link", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  const unique = `${Date.now()}-${testInfo.retry}-${Math.random().toString(36).slice(2, 10)}`;
  const slug = `article-source-${unique}`;
  const sourceUrl = "https://www.bilibili.com/video/BV1WRRXBZE9r/";

  try {
    await loginAsAdministrator(page);
    await page.goto("/admin/posts/");
    await startNewPost(page);
    await page.getByLabel("标题").fill(`文章来源测试 ${unique}`);
    await openPostAdvancedSettings(page);
    await page.getByLabel("Slug").fill(slug);
    await page.getByLabel("发布日期").fill("2026-07-22");
    await page.getByLabel("规范链接（可选）").fill(sourceUrl);
    await page.getByLabel("摘要（可选）").fill("验证后台填写的原文来源会显示在文章页。");
    await page.getByLabel("分类").selectOption({ label: "开发" });
    await page.getByLabel("标签（可选）").fill("测试, 来源");
    await page.getByRole("textbox", { name: "Markdown 正文" }).fill("文章来源显示测试正文。");
    await page.getByLabel("保存为草稿").uncheck();
    await page.getByRole("button", { name: "保存文章" }).click();
    await expect(postRowBySlug(page, slug)).toBeVisible();

    await page.goto(`/posts/${slug}/`);
    const sourceLink = page.getByRole("link", { name: "查看原文来源" });
    await expect(sourceLink).toBeVisible();
    await expect(sourceLink).toHaveAttribute("href", sourceUrl);
    await expect(sourceLink).toHaveAttribute("target", "_blank");
  } finally {
    await page.goto("/admin/posts/");
    const row = postRowBySlug(page, slug);
    if (await row.count()) {
      await row.getByRole("button", { name: "删除" }).click();
      await page.locator("[data-post-delete-dialog] [data-confirm-post-delete]").click();
      await expect(row).toHaveCount(0);
    }
  }
});

test("mobile cover picker shows upload feedback and a preview", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-390", "手机上传流程只在一个窄屏尺寸执行。");
  await loginAsAdministrator(page);
  await page.goto("/admin/posts/");
  await startNewPost(page);
  const draftToken = await page.locator('input[name="draftToken"]').inputValue();
  let slug = "";

  try {
    await page.getByLabel("标题").fill("手机图片保存测试");
    const slugPreviewText = (await page.locator("[data-post-slug-preview]").textContent()) ?? "";
    slug = slugPreviewText.replace(/^\/posts\/|\/$/g, "");
    await page.getByRole("textbox", { name: "Markdown 正文" }).fill("手机图片保存测试正文。");
    const chooserPromise = page.waitForEvent("filechooser");
    await page.locator("[data-post-cover-browse]").click();
    await (await chooserPromise).setFiles("tests/fixtures/post-cover.png");

    await expect(page.locator("[data-post-cover-image]")).toBeVisible();
    await expect(page.locator("[data-post-cover-status]")).toContainText(/正在上传|封面已上传/);
    await expect(page.locator("[data-post-cover-status]")).toBeVisible();
    await page.getByRole("button", { name: "保存文章" }).click();
    await expect(postRowBySlug(page, slug)).toContainText("手机图片保存测试");
  } finally {
    const warnings: string[] = [];
    if (slug) await cleanupPostsBySlug(page, [slug], warnings);
    await page.request.delete(`/api/admin/post-assets/drafts/${draftToken}/`);
    if (warnings.length > 0) {
      await testInfo.attach("mobile-cover-cleanup-warnings", {
        body: warnings.join("\n"),
        contentType: "text/plain",
      });
    }
  }
});

test("administrator uploads and replaces shared avatar from profile and about tabs", async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "共享头像写入流程只执行一次。");
  let originalProfile: Record<string, unknown> | undefined;
  let originalAbout: Record<string, unknown> | undefined;

  try {
    await loginAsAdministrator(page);
    const [profileRes, aboutRes] = await Promise.all([
      page.request.get("/api/admin/settings/profile/"),
      page.request.get("/api/admin/settings/about/"),
    ]);
    expect(profileRes.ok()).toBe(true);
    expect(aboutRes.ok()).toBe(true);
    originalProfile = ((await profileRes.json()) as { data: Record<string, unknown> }).data;
    originalAbout = ((await aboutRes.json()) as { data: Record<string, unknown> }).data;

    await page.goto("/admin/content/");
    await expect(page.locator('[data-setting-editor][data-setting-key="profile"]')).toBeVisible();

    const profileTrigger = page.locator('[data-avatar-upload-trigger="profile-avatar"]');
    await expect(profileTrigger).toBeVisible();
    const profileTriggerBox = await profileTrigger.boundingBox();
    expect(profileTriggerBox).not.toBeNull();
    expect(profileTriggerBox!.height).toBeGreaterThanOrEqual(44);

    const profileChooserPromise = page.waitForEvent("filechooser");
    await profileTrigger.click();
    await (await profileChooserPromise).setFiles("tests/fixtures/post-cover.png");

    const profileAvatarInput = page.locator(
      '[data-setting-field="avatar"] input[data-setting-path]',
    );
    await expect(profileAvatarInput).toHaveValue(/^\/media\/uploads\/.+\/$/);
    const firstAvatarUrl = await profileAvatarInput.inputValue();
    await expect(page.locator('[data-avatar-preview-image="profile-avatar"]')).toHaveAttribute(
      "src",
      firstAvatarUrl,
    );
    await expect(page.locator('[data-avatar-status="profile-avatar"]')).toContainText(
      "新头像已上传",
    );

    await page.getByRole("button", { name: "保存当前区域" }).click();
    await expect(page.locator("[data-setting-status]")).toContainText("已保存");

    await page.getByRole("button", { name: "关于页", exact: true }).click();
    await expect(page.locator('[data-setting-editor][data-setting-key="about"]')).toBeVisible();
    const aboutAvatarInput = page.locator("[data-shared-avatar-input]");
    await expect(aboutAvatarInput).toHaveValue(firstAvatarUrl);
    await expect(page.locator('[data-avatar-preview-image="about-avatar"]')).toHaveAttribute(
      "src",
      firstAvatarUrl,
    );

    await page.goto("/about/");
    const aboutPageAvatar = page.locator(".about-profile__avatar img");
    await expect(aboutPageAvatar).toHaveAttribute("src", firstAvatarUrl);
    expect((await request.get(`${firstAvatarUrl}?verify=${Date.now()}`)).status()).toBe(200);

    await page.goto("/admin/content/");
    await page.getByRole("button", { name: "关于页", exact: true }).click();
    await expect(page.locator('[data-setting-editor][data-setting-key="about"]')).toBeVisible();

    const aboutTrigger = page.locator('[data-avatar-upload-trigger="about-avatar"]');
    await expect(aboutTrigger).toBeVisible();
    const aboutChooserPromise = page.waitForEvent("filechooser");
    await aboutTrigger.click();
    await (await aboutChooserPromise).setFiles("tests/fixtures/post-inline.png");

    await expect(aboutAvatarInput).toHaveValue(/^\/media\/uploads\/.+\/$/);
    await expect(aboutAvatarInput).not.toHaveValue(firstAvatarUrl);
    const secondAvatarUrl = await aboutAvatarInput.inputValue();
    await expect(page.locator('[data-avatar-preview-image="about-avatar"]')).toHaveAttribute(
      "src",
      secondAvatarUrl,
    );

    await page.getByRole("button", { name: "保存当前区域" }).click();
    await expect(page.locator("[data-setting-status]")).toContainText("已保存（含共享头像）");

    await page.getByRole("button", { name: "个人资料", exact: true }).click();
    await expect(page.locator('[data-setting-editor][data-setting-key="profile"]')).toBeVisible();
    await expect(
      page.locator('[data-setting-field="avatar"] input[data-setting-path]'),
    ).toHaveValue(secondAvatarUrl);
    await expect(page.locator('[data-avatar-preview-image="profile-avatar"]')).toHaveAttribute(
      "src",
      secondAvatarUrl,
    );

    await page.goto("/about/");
    await expect(page.locator(".about-profile__avatar img")).toHaveAttribute(
      "src",
      secondAvatarUrl,
    );
    expect((await request.get(`${secondAvatarUrl}?verify=${Date.now()}`)).status()).toBe(200);

    await page.goto("/posts/astro-content-collections/");
    await expect(page.locator(".article-author img")).toHaveAttribute("src", secondAvatarUrl);
  } finally {
    const origin = page.url().startsWith("http")
      ? new URL(page.url()).origin
      : "http://127.0.0.1:4322";
    if (originalProfile) {
      await page.request.put("/api/admin/settings/profile/", {
        headers: { origin },
        data: originalProfile,
      });
    }
    if (originalAbout) {
      await page.request.put("/api/admin/settings/about/", {
        headers: { origin },
        data: originalAbout,
      });
    }
  }
});

test("profile and about avatar uploaders fit mobile viewport without overflow", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-390", "窄屏布局检查只在 390px 视口执行。");
  await loginAsAdministrator(page);
  await page.goto("/admin/content/");
  await expect(page.locator('[data-setting-editor][data-setting-key="profile"]')).toBeVisible();

  const checkNoOverflow = async (triggerSelector: string) => {
    const trigger = page.locator(triggerSelector);
    await expect(trigger).toBeVisible();
    const box = await trigger.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const widths = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  };

  await checkNoOverflow('[data-avatar-upload-trigger="profile-avatar"]');
  await page.getByRole("button", { name: "关于页", exact: true }).click();
  await expect(page.locator('[data-setting-editor][data-setting-key="about"]')).toBeVisible();
  await checkNoOverflow('[data-avatar-upload-trigger="about-avatar"]');
});

test("simplified post authoring supports plain Chinese Markdown import, auto image replacement, preview, and security page", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  test.setTimeout(120_000);
  const unique = `${Date.now()}-${testInfo.retry}`;
  const draftTokens: string[] = [];
  const mediaUrls: string[] = [];
  let savedSlug = "";

  try {
    await loginAsAdministrator(page);
    await page.goto("/admin/posts/");
    await startNewPost(page);
    draftTokens.push(await page.locator('input[name="draftToken"]').inputValue());

    await page.locator("[data-import-post-file]").setInputFiles({
      name: `中文快速随笔-${unique}.md`,
      mimeType: "text/markdown",
      buffer: Buffer.from(
        `# 无路径随笔 ${unique}\n\n一段没有 frontmatter 的正文。\n\n![本地示例](./assets/post-inline.png)\n`,
      ),
    });

    await expect(page.getByLabel("标题")).toHaveValue(`无路径随笔 ${unique}`);
    const localBanner = page.locator("[data-post-local-images]");
    await expect(localBanner).toBeVisible();
    await expect(localBanner).toContainText("post-inline.png");

    await page
      .locator("[data-post-local-images-upload]")
      .setInputFiles("tests/fixtures/post-inline.png");
    await expect(localBanner).toBeHidden();

    const markdownBody = page.getByRole("textbox", { name: "Markdown 正文" });
    await expect(markdownBody).toHaveValue(/!\[本地示例\]\(\/media\/uploads\/.+\/\)/);
    const bodyValue = await markdownBody.inputValue();
    const replacedUrl = bodyValue.match(/\((\/media\/uploads\/[^)]+)\)/)?.[1];
    if (replacedUrl) mediaUrls.push(replacedUrl);

    await page.locator("[data-post-preview-toggle]").click();
    await expect(page.locator("[data-post-preview]")).toBeVisible();
    await expect(page.locator("[data-post-preview] img")).toBeVisible();
    await page.locator("[data-post-preview-toggle]").click();

    await page.locator("[data-post-insert-inline]").first().click();
    await expect(markdownBody).toHaveValue(/!\[post inline\]\(\/media\/uploads\/.+\/\)/);

    const slugText = (await page.locator("[data-post-slug-preview]").textContent()) ?? "";
    savedSlug = slugText.replace(/^\/posts\/|\/$/g, "");
    await page.getByRole("button", { name: "保存文章" }).click();
    await expect(postRowBySlug(page, savedSlug)).toContainText(`无路径随笔 ${unique}`);

    await page.goto("/admin/security/");
    await expect(page.getByRole("heading", { level: 1, name: "账号安全" })).toBeVisible();
    await expect(page.locator("[data-admin-security]")).toContainText("zhao@zhao233.xyz");
  } finally {
    await cleanupArticleImageFixtures(
      page,
      savedSlug ? [savedSlug] : [],
      draftTokens,
      mediaUrls,
      testInfo,
    );
  }
});

test("uploaded project cover displays on home, projects index, and project detail", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "数据库写入流程只执行一次。");
  const unique = `${Date.now()}-${testInfo.retry}`;
  const projectTitle = `封面项目测试 ${unique}`;
  let projectId = "";
  let projectSlug = "";

  try {
    await loginAsAdministrator(page);
    await page.goto("/admin/projects/");
    await page.getByRole("button", { name: "新建项目" }).click();
    await page.getByLabel("标题").fill(projectTitle);
    await page.getByLabel("摘要").fill("验证上传的项目封面在前台三处正常展示。");
    await page.getByLabel("标签").fill("测试, 封面");
    await page.getByLabel("Markdown 正文").fill("项目封面展示测试正文。");
    await page.locator("[data-record-cover-upload]").setInputFiles("tests/fixtures/post-cover.png");
    const coverImg = page.locator("[data-record-cover-image]");
    await expect(coverImg).toBeVisible();
    const coverUrl = await coverImg.getAttribute("src");
    expect(coverUrl).toMatch(/^\/media\/uploads\/.+\/$/);

    await page.getByLabel("首页精选").check();
    await page.getByRole("button", { name: "保存项目" }).click();
    const row = page.locator("tr").filter({ hasText: projectTitle });
    await expect(row).toBeVisible();
    projectId = (await row.getAttribute("data-record-id")) ?? "";
    const rowText = (await row.textContent()) ?? "";
    projectSlug = rowText.match(/\/([a-z0-9-]+)\//)?.[1] ?? "";
    expect(projectSlug).not.toBe("");

    await page.goto("/");
    const homeCover = page.getByAltText(`${projectTitle} 封面`);
    await expect(homeCover).toBeVisible();
    await expect(homeCover).toHaveAttribute("src", coverUrl!);

    await page.goto("/projects/");
    const listCover = page.getByAltText(`${projectTitle} 封面`);
    await expect(listCover).toBeVisible();
    await expect(listCover).toHaveAttribute("src", coverUrl!);

    await page.goto(`/projects/${projectSlug}/`);
    const detailCover = page.getByAltText(`${projectTitle} 封面`);
    await expect(detailCover).toBeVisible();
    await expect(detailCover).toHaveAttribute("src", coverUrl!);
    await expect(detailCover).toHaveCSS("object-fit", "contain");
  } finally {
    if (projectId) {
      const origin = page.url().startsWith("http")
        ? new URL(page.url()).origin
        : "http://127.0.0.1:4322";
      await page.request.delete(`/api/admin/projects/${projectId}/`, { headers: { origin } });
    }
  }
});
