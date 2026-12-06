# 233昭个人博客

面向单博主长期维护的 Astro SSR 动态博客，采用「海风书志（Coastal Editorial）」前后台统一设计系统，运行于 Cloudflare Workers：

- **D1**：文章、项目、分类、友链、留言、音乐曲库、后台会话与页面设置
- **Workers KV**：后台上传的头像、插画和文章图片（上传前自动浏览器端无损 WebP 压缩）
- **Worker 静态资源**：仓库内置头像、默认封面与插画资源
- **单管理员后台**：`/admin/`（完整接入 `zhaozhao-theme` 浅/深/跟随系统深色模式）

仓库目标：[ZhaoJun233/zhaozhao-website](https://github.com/ZhaoJun233/zhaozhao-website) ｜ 线上站点：<https://zhao233.xyz>

## 核心特性

- **海风书志风前后台**：暖纸浅色与深海墨深色双主题、`>= 13px` 全局字号下限、`ClientRouter` 跨页平滑过渡与零闪烁主题持久化。
- **实时天气与持久化音乐**：顶栏与首页 Hero 折叠抽屉同步显示实时天气，跨页切换保持单一 `<audio>` 连续播放。
- **反垃圾防护**：留言簿集成 Cloudflare Turnstile 人机验证（本地未配置 `TURNSTILE_SECRET_KEY` 时自动跳过校验）。
- **独立邮件转发 Worker**：配套 [`email-forwarder/`](email-forwarder/README.md) 将域名来信多路转发至 Secret 配置的已验证邮箱。

## 本地开发

```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

- 前台：<http://127.0.0.1:4321/>
- 后台：<http://127.0.0.1:4321/admin/>
- 健康检查：<http://127.0.0.1:4321/api/health>

## 校验

```powershell
npm run cf:typegen
npm run check
npm test
npm run build
npm run test:e2e
npm run test:a11y
```

内容操作见 [AUTHORING.md](AUTHORING.md)，维护细则见 [内容维护说明](docs/CONTENT-MAINTENANCE.md)，部署步骤见 [Cloudflare 部署说明](docs/CLOUDFLARE-DEPLOYMENT.md)，邮件转发见 [email-forwarder/README.md](email-forwarder/README.md)。
