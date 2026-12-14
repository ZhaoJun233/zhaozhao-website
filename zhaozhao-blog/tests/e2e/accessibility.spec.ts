import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const representativePages = [
  ["首页", "/"],
  ["文章索引", "/posts/"],
  ["文章详情", "/posts/astro-content-collections/"],
  ["项目", "/projects/"],
  ["关于", "/about/"],
  ["搜索", "/search/"],
] as const;

for (const [label, path] of representativePages) {
  test(`${label}没有自动检测到的 WCAG A/AA 问题`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("#main-content")).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });
}

test("主题选择会持久化且保持正确的颜色模式", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "切换配色主题" }).click();
  await page.getByRole("menuitemradio", { name: "深色" }).click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("深色模式下 ClientRouter 软导航不会出现浅色闪屏", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "切换配色主题" }).click();
  await page.getByRole("menuitemradio", { name: "深色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.evaluate(() => {
    const win = window as typeof window & {
      __clientRouteProbe?: string;
      __themeChangesDuringNav?: Array<{
        source: string;
        theme: string | undefined;
        colorScheme: string;
      }>;
    };
    win.__clientRouteProbe = "kept";
    win.__themeChangesDuringNav = [];

    const record = (source: string) => {
      win.__themeChangesDuringNav!.push({
        source,
        theme: document.documentElement.dataset.theme,
        colorScheme: document.documentElement.style.colorScheme,
      });
    };

    const observer = new MutationObserver(() => record("mutation"));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });
    document.addEventListener("astro:after-swap", () => record("after-swap"));
  });

  await page.locator("footer a[href='/posts/']").click();
  await expect(page).toHaveURL(/\/posts\/$/);
  await page.locator("footer a[href='/about/']").click();
  await expect(page).toHaveURL(/\/about\/$/);

  const probe = await page.evaluate(() => {
    const win = window as typeof window & {
      __clientRouteProbe?: string;
      __themeChangesDuringNav?: Array<{
        source: string;
        theme: string | undefined;
        colorScheme: string;
      }>;
    };
    return {
      clientRouteProbe: win.__clientRouteProbe,
      theme: document.documentElement.dataset.theme,
      colorScheme: document.documentElement.style.colorScheme,
      changes: win.__themeChangesDuringNav ?? [],
    };
  });

  expect(probe.clientRouteProbe).toBe("kept");
  expect(probe.theme).toBe("dark");
  expect(probe.colorScheme).toBe("dark");
  expect(probe.changes.length).toBeGreaterThanOrEqual(2);
  expect(
    probe.changes.every((entry) => entry.theme === "dark" && entry.colorScheme === "dark"),
  ).toBe(true);
});

for (const [label, path] of representativePages.slice(0, 5)) {
  test(`${label}在深色模式下没有自动检测到的 WCAG A/AA 问题`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("zhaozhao-theme", "dark");
    });
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("#main-content")).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });
}

test("后台页面内容设置没有自动检测到的 WCAG A/AA 问题", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "认证后台检查只执行一次。");

  await page.goto("/admin/");
  await page.getByLabel("管理员密码").fill("233zhao-local-admin");
  await page.getByRole("button", { name: "进入后台" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "后台概览" })).toBeVisible();
  await page.goto("/admin/content/");
  await expect(page.locator('[data-setting-editor][data-setting-key="profile"]')).toBeVisible();
  const profileResults = await new AxeBuilder({ page })
    .include("#admin-main")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(profileResults.violations).toEqual([]);

  await page.getByRole("button", { name: "关于页", exact: true }).click();
  await expect(page.locator('[data-setting-editor][data-setting-key="about"]')).toBeVisible();
  const aboutResults = await new AxeBuilder({ page })
    .include("#admin-main")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(aboutResults.violations).toEqual([]);

  await page.getByRole("button", { name: "首页天气与音乐" }).click();
  await expect(page.locator('[data-setting-editor][data-setting-key="now_page"]')).toBeVisible();

  const results = await new AxeBuilder({ page })
    .include("#admin-main")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  expect(results.violations).toEqual([]);
});

test("后台登录页在深色模式下没有自动检测到的 WCAG A/AA 问题", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "认证后台检查只执行一次。");

  await page.addInitScript(() => {
    localStorage.setItem("zhaozhao-theme", "dark");
  });
  await page.goto("/admin/login/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("heading", { level: 1, name: "回到内容工作台" })).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  expect(results.violations).toEqual([]);
});

test("后台支持深色模式切换且页面内容与文章页没有自动检测到的 WCAG A/AA 问题", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1440", "认证后台检查只执行一次。");

  await page.goto("/admin/");
  await page.getByLabel("管理员密码").fill("233zhao-local-admin");
  await page.getByRole("button", { name: "进入后台" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "后台概览" })).toBeVisible();

  await page.locator("[data-theme-trigger]").click();
  await page.getByRole("menuitemradio", { name: "深色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");

  await page.goto("/admin/content/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator('[data-setting-editor][data-setting-key="profile"]')).toBeVisible();
  const darkProfileResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(darkProfileResults.violations).toEqual([]);

  await page.getByRole("button", { name: "关于页", exact: true }).click();
  await expect(page.locator('[data-setting-editor][data-setting-key="about"]')).toBeVisible();
  const darkAboutResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(darkAboutResults.violations).toEqual([]);

  await page.getByRole("button", { name: "首页天气与音乐" }).click();
  await expect(page.locator('[data-setting-editor][data-setting-key="now_page"]')).toBeVisible();

  const contentResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(contentResults.violations).toEqual([]);

  await page.goto("/admin/posts/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("heading", { level: 1, name: "文章管理" })).toBeVisible();

  const postsResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(postsResults.violations).toEqual([]);

  await page.goto("/admin/security/");
  await expect(page.getByRole("heading", { level: 1, name: "账号安全" })).toBeVisible();
  const securityResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(securityResults.violations).toEqual([]);
});
