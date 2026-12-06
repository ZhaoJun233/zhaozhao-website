# 233昭个人博客前端重构与美化计划

- **目标风格**：海风书志风（Coastal Editorial）
- **改造范围**：前台全部公开页面 + 后台令牌化与深色模式适配（Phase 0–5 完整范围）
- **状态**：已完成（Phase 0–5 全部代码实现、回归测试、全量自动化门禁与 38 组多视口浅深双主题真实渲染视觉验收已闭环）

---

## 交接速查（Handoff Quickstart）

- **文档定位**：本文件（`zhaozhao-blog/docs/plans/frontend-redesign-plan.md`）记录本次海风书志风前端重构与美化的最终设计决策、改动范围与验收基线。
- **工作区与应用根目录**：主仓库应用目录位于 `zhaozhao-blog/`（`Astro 7 SSR + Cloudflare Workers + D1/KV`），默认在 `master` 分支维护与发布。
- **当前进度**：Phase 0–5 全部完成；设计令牌、排版体系、公共页头/标题原语、首页/阅读页/发现页/辅助页重构、管理后台令牌化与深色模式适配均已落地，并通过类型检查、单测/Worker 测试、生产构建、全量 E2E、全量 WCAG A/AA 无障碍检测及 Cloudflare `wrangler deploy --dry-run`。
- **核心护栏**：
  - 不得破坏 `src/data/content.ts` 中的 Zod Schema 兼容性；
  - 不得引入 `/favicon.svg`；
  - 不得在 `README.md`、`AUTHORING.md`、`docs/CONTENT-MAINTENANCE.md` 中写入 `Docker`、`SQLite` 或 `BLOG_DATABASE_PATH`；
  - 未经用户明确授权，不得执行 `db:migrate:remote`、`wrangler deploy` 或变更线上 Secret。
- **启动与门禁命令**（在 `zhaozhao-blog/` 目录下执行）：`npm run check`、`npm test`、`npm run build`、`npm run test:e2e`、`npm run test:a11y`。

---

## 0. 已拍板设计决策清单（D1–D10）

| 编号 | 决策主题 | 最终结论 | 对源码与测试的影响 |
| :--- | :--- | :--- | :--- |
| **D1** | Hero 主视觉铺陈 | 全出血 `object-fit: cover` 并锚定 `top`（保护角色头顶蓝色花饰） | 更新 `HomeHero.astro`；同步更新 `tests/e2e/home.spec.ts` |
| **D2** | 桌面端天气音乐抽屉 | 桌面端默认折叠为浮标按钮，点击后展开完整面板 | 更新 `HomeWeatherMusic.astro`；同步更新 `home-weather-music.spec.ts` |
| **D3** | Hero 左侧文案区 | `<h1>` + 简介 + 去胶囊行内打字机 + 主按钮「开始阅读」+ 文字链「认识 233昭」（邮箱收归关于页与页脚） | 更新 `HomeHero.astro`；保留 `homepageSchema` 兼容 |
| **D4** | 顶栏导航密度 | 保留 8 项平铺导航，字号提至 `14px`，收紧天气/音乐触发器宽度并在 `<= 1120px` 隐藏天气 | 更新 `Header.astro` / `HeaderWeather.astro` / `HeaderMusicPlayer.astro`；零改 `navigation.json` |
| **D5** | 首页 `.site-status` 条 | 彻底移除 `.site-status` 与脉动绿点，折下直达精选文章 | 更新 `src/pages/index.astro`；保留 Schema 兼容；同步移除 `home.spec.ts` `.status-note` 断言 |
| **D6** | 文章封面适配策略 | `PostCard` 统一 `16:10` + `object-fit: cover`；`PostLayout` 详情头图保留 `object-fit: contain` | 更新 `PostCard.astro`；同步更新 `admin.spec.ts` 首页卡片断言 |
| **D7** | Webfont 加载策略 | Google Fonts `<link rel="preconnect">` + `display=swap` 预加载 `Noto Serif SC(600;700)` 与 `Plus Jakarta Sans` | 更新 `BaseLayout.astro` 与 `AdminLayout.astro`，移除延迟加载脚本 |
| **D8** | 装饰元素去噪尺度 | 全面清理英文 `.eyebrow`、非序数 `01/02/03`、日文竖排、飘落花瓣与几何圆环光斑；`/about/` 图注移至图框外 | 更新全站布局与组件样式；保持 `/about/` 头像卡片叠压与图源外链 |
| **D9** | 管理后台深色模式 | Phase 5 同步接入深色模式（复用 `zhaozhao-theme` 与 `tokens.css`、侧栏底部切换），并提字号 `>= 13px` | 更新 `AdminLayout.astro`、`AdminShell.astro` 与 `admin.css`；修 `var(--admin-muted)` |
| **D10** | 动效收口范围 | 彻底移除卡片/列表的 `[data-reveal]` 初始隐身淡入，仅保留 `160–220ms` 悬停/按压过渡与 `reduced-motion` | 更新 `global.css`，移除 `scroll-reveal.ts`；清理 `accessibility.spec.ts` 1600ms 硬等待说明 |

---

## 1. 重构背景与目标

重构前博客已经具备完整的 Astro 7 SSR + Cloudflare Workers + D1/KV 功能底座，包括首页实时天气与跨页持久化音乐播放器、文章目录与延伸阅读、分类/标签/归档/搜索、友链/留言簿以及单管理员后台。但在长期迭代叠加后，前端视觉层出现了字体加载延迟、微字号泛滥、装饰性模板元素过多、令牌与页面样式割裂等问题。

本次重构确立 **「海风书志 · Coastal Editorial」** 方向：

1. **保留个人气质**：延续暖纸底色（`#faf9f6`）、深海墨夜间底色（`#0d1316`）、海青主色（`--color-accent`）、克制的樱粉点缀与原创插画视觉记忆。
2. **去噪立序**：移除非序数编号、全大写英文眉题、日文竖排装饰字、飘落花瓣、脉动绿点与几何圆环光斑，让版面节奏回归排印比例、留白与 `1px` 结构细线。
3. **建立统一设计尺**：全站收口至 2 套核心字体与 3 级正文字号，彻底消除 `< 13px` 的不可读微文字，抽取公共页头与分区标题组件以消除 10 个内页的样式重复。

---

## 2. 改造前前端问题清单（基线诊断）

### 2.1 排版与字体加载

- **字体加载滞后与字重缺失**（[src/layouts/BaseLayout.astro](../../src/layouts/BaseLayout.astro)）：原实现通过 `requestIdleCallback(..., { timeout: 2500 })` 在 `window.load` 后异步挂载 Google Fonts，且 `Noto Serif SC` 仅请求 `600` 字重，但站内标题普遍声明 `font-weight: 700` 或 `750`，造成浏览器合成伪粗体与首屏字体闪烁。
- **大量 `< 13px` 微小字号**：
  - [src/components/home/HomeWeatherMusic.astro](../../src/components/home/HomeWeatherMusic.astro) 与 [src/components/layout/HeaderMusicPlayer.astro](../../src/components/layout/HeaderMusicPlayer.astro) 原样式大量使用 `0.48rem–0.66rem`（约 `7.7px–10.5px`）。
  - [src/components/layout/Header.astro](../../src/components/layout/Header.astro) 原桌面导航字号在 `<= 1120px` 缩至 `0.74rem`（约 `11.8px`）。
  - [src/pages/about.astro](../../src/pages/about.astro)、[src/layouts/PostLayout.astro](../../src/layouts/PostLayout.astro)、[src/styles/admin.css](../../src/styles/admin.css) 中广泛存在 `0.57rem–0.70rem` 文本。
- **正文阅读节奏断层**（[src/styles/prose.css](../../src/styles/prose.css)）：原正文字宽 `72ch` 对中文混合排版偏宽，且 `.prose > p:first-of-type` 强制放大至 `1.06em` 并改变正文色彩。

### 2.2 首屏与顶栏过载

- **顶栏信息密度过高**（[src/components/layout/Header.astro](../../src/components/layout/Header.astro)、[src/data/navigation.json](../../src/data/navigation.json)）：桌面单行同时排列 12 个交互控件，部分窄屏下容易拥挤。
- **Hero 首屏焦点分散**（[src/components/home/HomeHero.astro](../../src/components/home/HomeHero.astro)、[src/pages/index.astro](../../src/pages/index.astro)）：
  - 首屏同框叠加含渐变 mask 渐隐的 `contain` 插画、左侧 6 段文案/按钮/邮箱、默认展开的天气与音乐浮窗、5 片持续循环飘落的 `.hero-petal` 以及右侧竖排滚动提示；
  - 折下紧接 `.site-status` 状态条，含持续脉动绿点伪元素及与下方 `TopicBand` 重复的分类摘要。

### 2.3 装饰性模板噪声与首屏隐身

- **装饰标签与伪编号泛滥**：多处区块在标题上方堆叠带横线的全大写英文 `.eyebrow` 与非序数编号 `01/02/03`（如 [FeaturedPosts.astro](../../src/components/home/FeaturedPosts.astro)、[FeaturedProjects.astro](../../src/components/home/FeaturedProjects.astro)、[RelatedPosts.astro](../../src/components/blog/RelatedPosts.astro)、[PostLayout.astro](../../src/layouts/PostLayout.astro)、[TableOfContents.astro](../../src/components/blog/TableOfContents.astro)）。
- **边缘竖排字与背景光斑**：首页 4 个区块右侧挂接纯装饰日文竖排字（`綴る`、`つくる`、`感じる`、`暮らす`）；[global.css](../../src/styles/global.css)、[Footer.astro](../../src/components/layout/Footer.astro)、[PostLayout.astro](../../src/layouts/PostLayout.astro)、[friends.astro](../../src/pages/friends.astro)、[guestbook.astro](../../src/pages/guestbook.astro)、[search.astro](../../src/pages/search.astro) 重复叠加双色径向渐变光斑与空心几何圆环。
- **全站 `data-reveal` 隐藏副作用**（[src/styles/global.css](../../src/styles/global.css)、已移除脚本 `src/scripts/scroll-reveal.ts`）：首屏外卡片初始被设为 `opacity: 0`，不仅造成快速滚动时的渲染空白，也导致 [tests/e2e/accessibility.spec.ts](../../tests/e2e/accessibility.spec.ts) 曾需要固定等待 `1600ms`。

### 2.4 设计令牌与组件样式割裂

- **令牌命名冗余与硬编码回退**：[src/styles/tokens.css](../../src/styles/tokens.css) 原先保留历史别名；[PostCard.astro](../../src/components/blog/PostCard.astro)、[archive.astro](../../src/pages/archive.astro)、[categories/index.astro](../../src/pages/categories/index.astro)、[tags/index.astro](../../src/pages/tags/index.astro) 残留硬编码 fallback。
- **内页页头重复与断点碎片化**：10 个内页各自复制了一套 `.xxx-hero` / `.xxx-heading` 布局，媒体查询断点分散于 `600px` 到 `1120px` 之间。
- **封面裁剪方式不统一**（[PostCard.astro](../../src/components/blog/PostCard.astro)）：`featured` / `standard` 卡片原使用 `object-fit: contain`，而 `compact` 模式使用 `object-fit: cover`。
- **后台样式脱离主题系统**（[src/styles/admin.css](../../src/styles/admin.css)）：原硬编码约 30 处色值、引用了未定义的 `var(--admin-muted)`，且未接入深色模式与 `>= 13px` 字号规范。

---

## 3. 设计系统规范

### 3.1 色彩角色表

| 角色 | 浅色模式（`#faf9f6` 暖纸体系） | 深色模式（`#0d1316` 深海墨体系） | 职责说明 |
| :--- | :--- | :--- | :--- |
| 页面主背景 `--color-bg` | `#faf9f6` | `#0d1316` | 全站背景画布，移除全屏双色径向光斑 |
| 次级表面 `--color-bg-soft` | `#f3f2ee` | `#121a1e` | 软分区带、输入底色、页脚与目录底板 |
| 抬升卡片 `--color-surface-raised` | `#ffffff` | `#19242a` | 文章卡片、项目卡片、表单与浮层主体 |
| 主正文 `--color-text` | `#1c2629` | `#eef4f4` | 标题与强对比正文（满足 WCAG AA） |
| 辅助/弱化文本 `--color-text-muted` | `#566368` | `#98a9ad` | 元信息、日期、页码与辅助说明 |
| 主强调色 `--color-accent` / `-strong` | `#0d757f` / `#075f68` | `#6fd0d8` / `#9ee5ea` | 主按钮、当前导航、链接激活态与焦点环 |
| 微语义点缀 `--color-pink` / `-strong` | `#b83b5f` / `#9f3052` | `#f19cb5` / `#ffc4d5` | 仅用于音乐播放态、引用左线、标签 `#` 与危险/校验提示，不再用于大面积渐变装饰条 |
| 语义状态（成功 / 警示） | `#247b56` / `#925f0e` | `#6fd09d` / `#ebb95f` | 项目状态标识、操作反馈提示 |

### 3.2 字体与 3 级正文字号纪律

- **字体家族（2 套主体 + 1 套代码语义）**：
  - 展示/标题 `--font-serif`：`Noto Serif SC`（预加载 `600;700` 字重）配系统中文衬线回退。
  - 正文/UI `--font-sans`：`Plus Jakarta Sans`（预加载 `500;600;700`）配系统中文无衬线回退。
  - 代码与键盘标记 `--font-mono`：仅用于 `prose` 代码块与 `<kbd>`；数值、日期、计数统一使用 `font-variant-numeric: tabular-nums`。
- **3 级正文尺度（Hero `<h1>`、页面 `<h1>` 与顶栏品牌字标豁免）**：
  - `--text-lg`：`clamp(1.25rem, 1.8vw, 1.5rem)`（`20px–24px`，卡片标题与小节标题）
  - `--text-base`：`1rem`（`16px`，正文段落、列表、输入框与主要阅读内容）
  - `--text-sm`：`0.875rem`（`14px`，元信息、标签、次要按钮与页脚链接；**全站强制下限 `--text-min: 0.8125rem / 13px`**）
- **版心与断点收敛**：
  - 阅读宽度 `--prose-width: 64ch`；取消首段字号突兀放大，保持连续阅读节奏一致。
  - 前台统一 3 档响应式断点：`640px`（手机单列）、`900px`（移动抽屉菜单与双列切换）、`1120px`（紧凑桌面布局，隐藏顶栏天气胶囊）；后台沿用 `1050px` / `760px` 控制台断点体系。

### 3.3 动效与交互卫生

- **立即可见**：移除卡片、列表和页脚的 `[data-reveal]` 初始透明隐藏，保证滚动直达内容即刻可读。
- **克制反馈**：全站交互统一使用 `160ms–220ms cubic-bezier(0.22, 1, 0.36, 1)`，仅作用于显式属性（`transform`、`opacity`、`border-color`、`background-color`、`color`），禁用 `transition: all`。
  - 卡片悬停：`translateY(-2px)` 与边框提亮；
  - 封面图片悬停：`scale(1.025)`；
  - 移除飘落花瓣、绿点脉冲光圈与封面扫光伪元素；
  - 完整保留 `@media (prefers-reduced-motion: reduce)` 降级保护（含黑胶旋转停止）。

---

## 4. 硬性契约与测试同步清单

### 4.1 严格保留不变的契约

1. **D1 可编辑内容 Schema**（[src/data/content.ts](../../src/data/content.ts)）：不删除或破坏 `navigationSchema`、`homepageSchema`（含 `status`、`hero.typingPhrases`）、`aboutSchema`、`friendsSchema`、`guestbookSchema`、`nowPageSchema`、`creditsSchema`、`pageCopySchema` 字段，保障 `/admin/content/` 与历史数据导入 100% 兼容。
2. **顶栏与跨页导航**（[tests/e2e/supporting-pages.spec.ts](../../tests/e2e/supporting-pages.spec.ts)）：保持 8 项 `<header>` 导航链接与 `ClientRouter` 全局滚动监听单次注册。
3. **音乐与天气核心交互**（[tests/e2e/home-weather-music.spec.ts](../../tests/e2e/home-weather-music.spec.ts)）：
   - `#weather-music` 位于 `.home-hero` 内且不与 `.hero-scroll` 重叠；
   - `[data-weather-music-toggle]` 控制 `#hero-weather-music-panel`（`aria-controls`、`aria-expanded`、`localStorage` 记忆与折叠态 `inert`），移动端位于 `.hero-copy` 下方且触控目标 `>= 44×44px`；
   - `[data-header-weather]` 在 `<= 1120px` 隐藏；`[data-header-music-player]` 维持 `transition:persist="site-music-player"` 单例 `<audio data-site-audio>`；`[data-music-vinyl]` 保持 `now-spin` 动画；
   - 由 `weather-bus.ts` 作为唯一 `site:weather-snapshot` 广播源，确保首页抽屉与顶栏天气同步零自递归、零异常。
4. **文章详情头图**（[tests/e2e/admin.spec.ts](../../tests/e2e/admin.spec.ts)）：`.article-cover img` 维持 `object-fit: contain` 完整展示原图。
5. **无障碍与资源护栏**：
   - [tests/e2e/accessibility.spec.ts](../../tests/e2e/accessibility.spec.ts)：浅/深双主题代表页、`/admin/login/`、`/admin/content/`、`/admin/posts/` 维持 WCAG 2.0/2.1 A/AA 零违规，保留 `localStorage["zhaozhao-theme"]`，且深色模式 `ClientRouter` 软导航无浅色闪屏。
   - [tests/unit/authoring.test.ts](../../tests/unit/authoring.test.ts)：禁止引入或保留 `public/favicon.svg`，维护文档不出现已废弃本地技术栈字样。

### 4.2 已同步更新的 E2E 断言清单

以下测试修改已由 D1/D2/D3/D5/D6/D9/D10 决策及复审整改确认并完成同步：

1. [tests/e2e/home.spec.ts](../../tests/e2e/home.spec.ts)：Hero 主图断言由 `object-fit: contain` 更新为 `cover`（配合 `object-position: top`）；移除 `.site-status`、`.status-note` 与 `home-email` 断言（邮箱已按 D3 收归关于页与页脚）。
2. [tests/e2e/home-weather-music.spec.ts](../../tests/e2e/home-weather-music.spec.ts)：桌面端 `#weather-music` 默认态由展开更新为默认折叠（保留 `localStorage` 偏好覆盖与展开/关闭完整测试），并新增天气快照同步零 `pageerror`/零递归回归测试。
3. [tests/e2e/admin.spec.ts](../../tests/e2e/admin.spec.ts)：首页文章卡片封面由 `object-fit: contain` 更新为 `cover`（详情头图维持 `contain`），并修正删除请求 `origin` 头与草稿编辑器就绪等待。
4. [tests/e2e/accessibility.spec.ts](../../tests/e2e/accessibility.spec.ts)：移除对 `[data-reveal]` 1600ms 过渡等待的注释依赖，新增 `/admin/login/`、`/admin/content/`、`/admin/posts/` 深色模式切换与 WCAG A/AA 检查，以及深色模式 `ClientRouter` 软导航无浅色闪屏测试。
5. [tests/e2e/supporting-pages.spec.ts](../../tests/e2e/supporting-pages.spec.ts)：因 D3 将联系邮箱同步展示于关于页与页脚，将 `/about/` 的邮箱链接定位器收窄至 `#main-content`，避免页面双 `mailto:` 链接引发 strict mode 冲突。

---

## 5. 分阶段实施清单与交付记录（Phase 0–5 全部完成）

### Phase 0：计划落盘与 `smyw` 交互原型（已完成）
- **交付物**：本计划文档（`zhaozhao-blog/docs/plans/frontend-redesign-plan.md`）及本地 `.smyw` 交互线框原型方案（已用于 D1–D10 评审拍板）。
- **结论**：全部 10 项设计决策拍板完成。

### Phase 1：设计令牌、字体加载与共用版式原语（已完成）
- **涉及文件**：[src/styles/tokens.css](../../src/styles/tokens.css)、[src/styles/global.css](../../src/styles/global.css)、[src/layouts/BaseLayout.astro](../../src/layouts/BaseLayout.astro)、[tests/e2e/accessibility.spec.ts](../../tests/e2e/accessibility.spec.ts)；移除 `src/scripts/scroll-reveal.ts`；新增 [PageHeader.astro](../../src/components/layout/PageHeader.astro)、[SectionHeader.astro](../../src/components/layout/SectionHeader.astro)。
- **完成情况**：建立语义化色彩令牌与 `--text-min / --text-sm / --text-base / --text-lg` 字号尺度；接入 Google Fonts `preconnect` + `display=swap` 同步预加载 `Noto Serif SC(600;700)` 与 `Plus Jakarta Sans(500;600;700)`；移除双色径向背景光斑与 `[data-reveal]` 隐藏逻辑；提供共用 `<PageHeader>` 与 `<SectionHeader>`。

### Phase 2：顶栏、页脚与首页重构美化（已完成）
- **涉及文件**：[Header.astro](../../src/components/layout/Header.astro)、[HeaderWeather.astro](../../src/components/layout/HeaderWeather.astro)、[HeaderMusicPlayer.astro](../../src/components/layout/HeaderMusicPlayer.astro)、[ThemeToggle.astro](../../src/components/ui/ThemeToggle.astro)、[MobileNav.astro](../../src/components/layout/MobileNav.astro)、[Footer.astro](../../src/components/layout/Footer.astro)、[HomeHero.astro](../../src/components/home/HomeHero.astro)、[HomeWeatherMusic.astro](../../src/components/home/HomeWeatherMusic.astro)、[WeatherPanel.astro](../../src/components/now/WeatherPanel.astro)、[MusicPlayer.astro](../../src/components/now/MusicPlayer.astro)、[index.astro](../../src/pages/index.astro)、[FeaturedPosts.astro](../../src/components/home/FeaturedPosts.astro)、[TopicBand.astro](../../src/components/home/TopicBand.astro)、[FeaturedProjects.astro](../../src/components/home/FeaturedProjects.astro)、[HomeIntroduction.astro](../../src/components/home/HomeIntroduction.astro)、[weather-bus.ts](../../src/scripts/weather-bus.ts)、[header-weather.ts](../../src/scripts/header-weather.ts)、[home-weather-music.ts](../../src/scripts/home-weather-music.ts)、[theme.ts](../../src/scripts/theme.ts)。
- **完成情况**：`HomeHero` 全出血 `cover` 锚定 `center top`，桌面/移动端抽屉默认折叠并由 `weather-bus.ts` 统一广播天气快照（消除同名事件自递归）；移除 `.site-status`、花瓣、伪编号、日文竖排与图内悬浮胶囊；`theme.ts` 接入 `astro:before-swap` / `astro:after-swap` 消除深色模式软导航闪屏。

### Phase 3：文章阅读体验与内容发现页重构（已完成）
- **涉及文件**：[PostLayout.astro](../../src/layouts/PostLayout.astro)、[prose.css](../../src/styles/prose.css)、[PostCard.astro](../../src/components/blog/PostCard.astro)、[PostMeta.astro](../../src/components/blog/PostMeta.astro)、[TagList.astro](../../src/components/blog/TagList.astro)、[TableOfContents.astro](../../src/components/blog/TableOfContents.astro)、[RelatedPosts.astro](../../src/components/blog/RelatedPosts.astro)、[Comments.astro](../../src/components/blog/Comments.astro)、[Pagination.astro](../../src/components/blog/Pagination.astro) 与 8 个文章/分类/标签/归档/搜索页面。
- **完成情况**：`prose.css` 收敛为 `64ch` 阅读宽度与连续正文节奏；`PostCard` 统一 `16:10` `cover`；`PostLayout` 详情头图保持 `contain` 并将桌面断点对齐 `1120px`；全部发现页接入 `<PageHeader>`。

### Phase 4：项目、关于、友链、留言簿与辅助页统一（已完成）
- **涉及文件**：[projects/index.astro](../../src/pages/projects/index.astro)、[projects/[...slug].astro](../../src/pages/projects/[...slug].astro)、[ProjectCard.astro](../../src/components/project/ProjectCard.astro)、[ProjectFilters.astro](../../src/components/project/ProjectFilters.astro)、[about.astro](../../src/pages/about.astro)、[friends.astro](../../src/pages/friends.astro)、[guestbook.astro](../../src/pages/guestbook.astro)、[credits.astro](../../src/pages/credits.astro)、[404.astro](../../src/pages/404.astro)、[manifest.webmanifest.ts](../../src/pages/manifest.webmanifest.ts)、[tokens.css](../../src/styles/tokens.css)。
- **完成情况**：所有辅助页统一 `<PageHeader>`，移除旧 `.eyebrow` 与空心圆环，将 `/about/` 画作图注移至图框下方，清理 `tokens.css` 过渡别名并全局收敛色值令牌。

### Phase 5：后台界面令牌化、字号修复与深色模式适配（已完成）
- **涉及文件**：[src/styles/admin.css](../../src/styles/admin.css)、[src/layouts/AdminLayout.astro](../../src/layouts/AdminLayout.astro)、[src/components/admin/AdminShell.astro](../../src/components/admin/AdminShell.astro)、[src/components/admin/AdminMusicManager.astro](../../src/components/admin/AdminMusicManager.astro)、[src/pages/admin/data.astro](../../src/pages/admin/data.astro)、[tests/e2e/accessibility.spec.ts](../../tests/e2e/accessibility.spec.ts)。
- **完成情况**：全量重写 `admin.css` 接入 `tokens.css`（0 硬编码色值、修复 `var(--admin-muted)`、全站后台字号 `>= 13px`）；在 `AdminLayout.astro` 同步预加载 `zhaozhao-theme` 与 Google Fonts；在 `AdminShell.astro` 侧栏底部接入浅色/深色/跟随系统切换控件；对齐后台 `760px` 移动断点并修复窄屏表格对齐。

---

## 6. 验收结果摘要

1. **自动化门禁（在 `zhaozhao-blog/` 全量通过）**：
   - `npm run check`（`astro check && tsc --noEmit`）0 错误、0 警告；
   - `npm test`（`test:unit` + `test:workers`）全部通过；
   - `npm run build` 构建成功（且确认 `dist/client/favicon.svg` 不存在）；
   - `npm run test:e2e` 与 `npm run test:a11y` 全部 5 个 Playwright 项目全绿通过（包含天气同步零递归、`ClientRouter` 深色模式零闪屏与后台深色模式 WCAG 2.0/2.1 A/AA 校验）。
2. **多视口真实渲染视觉验收**：
   - 覆盖 `1440×900`、`1024×768`、`390×844`、`320×568` 四档视口及浅色/深色双主题共 38 组真实渲染视图，已完成首轮瑕疵定位（移除 offscreen `content-visibility: auto` 与 `scrollbar-gutter: stable`、补充表格表头 `white-space: nowrap`）及二轮复查，全部视口 0 水平溢出、0 `< 13px` 微文字。
3. **离线原型归档说明**：
   - 重构前后的线框结构对比原型曾保存在本地工作目录缓存 `.smyw/20261206-frontend-redesign/`（已纳入 `.gitignore`，仅作本地设计评审留痕，不随代码库推送远端）。
