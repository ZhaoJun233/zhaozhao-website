# Cloudflare 原生部署

部署目标为 Cloudflare Workers，数据使用 D1，后台上传媒体使用 Workers KV。GitHub 仓库为 `ZhaoJun233/zhaozhao-website`，生产分支为 `master`。

## 1. 创建资源

在已登录 Wrangler 的终端执行：

```powershell
npx wrangler d1 create zhaozhao-blog
npx wrangler kv namespace create zhaozhao-media
```

D1 创建命令会返回真实 `database_id`，KV 创建命令会返回真实命名空间 `id`。将它们分别写入 `wrangler.jsonc` 的 D1 与 KV 配置，然后提交。

绑定名称保持固定：

- D1：`DB`
- KV：`MEDIA`
- Worker：`zhaozhao-website`

## 2. 设置管理员与防护 Secrets

```powershell
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put ADMIN_SESSION_SECRET
npx wrangler secret put TURNSTILE_SECRET_KEY
# 可选：开启新留言邮件通知（未配置时自动跳过发信）
npx wrangler secret put RESEND_API_KEY
```

- `ADMIN_PASSWORD` 使用独立强密码；`ADMIN_SESSION_SECRET` 使用足够长的随机值。
- `TURNSTILE_SECRET_KEY` 用于配合 `wrangler.jsonc` 中的 `PUBLIC_TURNSTILE_SITE_KEY` 在服务端校验留言簿 Turnstile Token；本地开发默认不配置该 Secret，服务端会自动跳过远端校验。
- `RESEND_API_KEY` 用于新留言入库后通过 Resend API 异步发送待审核邮件通知（默认发往 `zhao@zhao233.xyz`，可通过环境变量 `NOTIFY_EMAIL_FROM` / `NOTIFY_EMAIL_TO` 覆盖）；未配置时自动跳过。
- 所有 Secret 仅保存在 Cloudflare，严禁提交到 Git。

## 3. 迁移和部署

```powershell
npm ci
npm run cf:typegen
npm run lint
npm run check
npm test
npm run build
npm run test:e2e
npm run test:a11y
npx wrangler deploy --dry-run
npm run db:migrate:remote
npm run deploy
```

`wrangler deploy --dry-run` 应列出 D1 绑定 `DB` 和 KV 绑定 `MEDIA`。首次远程迁移会按顺序执行 `migrations/` 下全部脚本（当前至 `0012_rate_limits.sql`）：

- `0001_schema.sql` – `0002_seed.sql`：初始化基础表结构与站点默认种子内容。
- `0003_remove_environment_copy.sql`：更新页脚与时间线文案。
- `0004_post_media.sql` – `0005_media_cleanup_claims.sql`：创建文章媒体、引用关系、清理 claim/lease 及可续跑回填状态。
- `0006_remove_obsolete_giscus_credit.sql` – `0007_profile_email.sql`：清理过时鸣谢项并初始化资料邮箱字段。
- `0008_now_music_weather.sql` – `0010_music_audio_url.sql`：新增音乐曲库表、移除独立 `/now/` 导航并补充自定义音频字段。
- `0011_profile_domain_email.sql`：将站点资料对外联系邮箱切换为 `zhao@zhao233.xyz`。
- `0012_rate_limits.sql`：创建 D1 持久化限流表 `rate_limit_buckets`，供留言接口与后台登录共用。

远程迁移与部署都应在本地验证和变更审查通过后执行。

部署完成后先做基础烟雾检查：

```text
GET  /                       -> 200
GET  /admin/posts/           -> 302（无会话），200（已登录）
POST /api/admin/post-assets/ -> 401（无会话）
GET  /rss.xml                -> 200
```

随后登录后台并打开 `/admin/posts/`，触发一批旧文章媒体回填。历史文章较多时重复打开页面，或重复请求 `POST /api/admin/post-assets/backfill/`，直到响应 `done: true`；每批使用持久游标和文章快照保护，不会用旧正文覆盖并发编辑。然后按以下顺序验证共享引用与最终清理：

1. 创建文章 A，上传一张封面和一张正文图片，保存后确认两个 `/media/uploads/.../` 地址均返回 200。
2. 创建文章 B，在 Markdown 中复用文章 A 的正文图片 URL 并保存。
3. 删除文章 A，确认预览显示 1 张共享图片；删除后封面最终返回 404，而复用的正文图片仍返回 200。
4. 删除文章 B，使用带随机查询参数的正文图片 URL 轮询，确认最后一个引用移除后最终返回 404。
5. 用只读远程查询确认没有遗留清理任务：

```powershell
npx wrangler d1 execute zhaozhao-blog --remote --command "SELECT COUNT(*) AS cleanup_pending FROM media_cleanup_jobs;"
```

预期 `cleanup_pending` 为 `0`。若大于 `0`，先保留现场并检查 `attempts` 与 `last_error`，不要直接修改远程表。

## 4. 现有数据切换

1. 从旧站后台“数据与备份”下载 v2 JSON，并单独备份 Workers KV 图片对象。
2. 完成远程迁移和 Worker 部署。
3. 登录新站后台“数据与备份”。
4. 导入 JSON，并核对文章、项目、分类、友链、页面设置和留言数量。
5. 恢复 KV 对象；对旧 JSON 中引用但未进入静态资源或 KV 的图片重新上传并更新对应路径。
6. 验证完成后再切换域名。

## 5. GitHub 连接

Cloudflare Workers Builds 可连接 `ZhaoJun233/zhaozhao-website`：

- Production branch：`master`
- Build command：`npm run build`
- Deploy command：`npx wrangler deploy`
- Root directory：`zhaozhao-blog`
- Node.js：使用 Cloudflare 当前受支持的 LTS 版本（仅影响构建；运行时 Node.js 兼容级别由 `compatibility_date` 决定，见下）

### 运行时 Node.js 兼容级别

Worker 运行时的 Node.js 兼容级别由 `wrangler.jsonc` 的 `compatibility_date` 决定，而不是由构建用的 Node.js 版本决定：

- `compatibility_date` ≥ `2026-08-04`：Workers 默认启用 `nodejs_compat` 与 `nodejs_compat_v2`，Node.js 内置模块与 polyfill 无需额外配置，这也是当前使用的最新级别（当前 `2026-10-22`）。
- `2024-09-23` ~ `2026-08-03`：`nodejs_compat` 会启用 v2；加 `no_nodejs_compat_v2` 可退回 v1。
- ≤ `2024-09-22`：需要同时写 `nodejs_compat` 和 `nodejs_compat_v2`。

升级步骤：更新 `compatibility_date` 后执行 `npm run cf:typegen`、`npm test`、`npm run build`，再 `npx wrangler deploy`。升级前请对照 [Compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) 中两个日期之间新增的默认 flag，确认没有影响本项目。`tests/unit/authoring.test.ts` 会断言该日期不早于 v2 默认启用的门槛。

在 Cloudflare 项目设置中确认 D1、KV 绑定与上述 Secrets（`ADMIN_PASSWORD`、`ADMIN_SESSION_SECRET`、`TURNSTILE_SECRET_KEY`，以及可选的 `RESEND_API_KEY`）已存在。

### GitHub Actions 工作流说明

- `.github/workflows/ci.yml`：每次 `push (master)` 与 `pull_request` 自动执行 Biome 校验、类型检查、单测/Workers 集成测试、构建、`wrangler deploy --dry-run` 以及 Playwright E2E 与 Axe 无障碍测试。
- `.github/workflows/deploy.yml`：仅手动触发（`workflow_dispatch`），不与 Cloudflare Workers Builds 自动部署冲突；如需手动经由 GitHub Actions 执行远程迁移与部署，请在 GitHub 仓库 Secrets 配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`。
- `.github/workflows/uptime.yml`：每 30 分钟探测 `https://zhao233.xyz/api/health?deep=1`，连续失败自动创建/更新 `uptime-incident` Issue，恢复后自动关闭。

## 6. 双域名与路由配置

`wrangler.jsonc` 当前通过 Custom Domains 绑定主域名与旧域名两条生产路由：

- **主站域名**：`zhao233.xyz`（对应 `PUBLIC_SITE_URL = "https://zhao233.xyz"`，决定 canonical、sitemap、RSS 与 Web App Manifest 输出）
- **历史兼容域名**：`zhao233.de5.net`（对应 `LEGACY_SITE_URL = "https://zhao233.de5.net"`，保留既有访问与跳转到主域名）

若调整主域名，请在 Worker 的 Domains & Routes 中同步域名记录并更新 `PUBLIC_SITE_URL` 后重新部署，随后核对 canonical、sitemap、robots、RSS 与 Web App Manifest 输出。

## 7. 邮件转发 Worker（`email-forwarder/`）

域名邮箱 `zhao@zhao233.xyz` 的多目标并发转发由独立 Worker `zhaozhao-email-forwarder` 承担（配置见 [email-forwarder/README.md](../email-forwarder/README.md)）：

- 仅包含 `email()` 处理器（`workers_dev: false`，`compatibility_date: "2026-10-22"`）；
- 转发目标通过 Secret `FORWARD_DESTINATIONS`（逗号分隔已验证邮箱）配置，不写入仓库源码：

```powershell
cd email-forwarder
npx wrangler secret put FORWARD_DESTINATIONS -c wrangler.jsonc
npx wrangler deploy --dry-run -c wrangler.jsonc
npx wrangler deploy -c wrangler.jsonc
```

## 8. 备份和回滚

- 内容回滚：在后台导入部署前保存的 JSON。
- 代码回滚：重新部署 Git 历史中的稳定提交。
- D1 结构回滚：优先新增修复迁移，不修改已执行的迁移文件。
- KV 回滚：恢复键值对象或把页面设置改回已有媒体路径。

注意：v2 JSON 只保存媒体元数据和引用关系，不含 KV 二进制对象。只有 JSON 的回滚不构成完整图片恢复。

发布前可执行：

```powershell
npm run build
npx wrangler deploy --dry-run
```

远程操作前再次确认 D1 `database_id`、KV `id`、Worker 名称、生产分支和目标账号。
