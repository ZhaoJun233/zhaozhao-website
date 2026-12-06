# 233昭个人博客（zhaozhao-website）

面向单博主长期维护的 **Astro 7 SSR** 个人动态博客，部署于 **Cloudflare Workers + D1 + Workers KV**。

- **线上地址**：<https://zhao233.xyz>（历史域名兼容：<https://zhao233.de5.net>）
- **代码仓库**：[ZhaoJun233/zhaozhao-website](https://github.com/ZhaoJun233/zhaozhao-website)
- **视觉体系**：「海风书志 · Coastal Editorial」浅/深双主题，涵盖全部公开页面与单管理员后台（`/admin/`）

## 仓库结构

- [`zhaozhao-blog/`](zhaozhao-blog/README.md)：主博客应用（Astro 7 SSR、Cloudflare Workers 适配器、D1 迁移、Workers KV 媒体存储、Playwright E2E 与 Axe 无障碍测试）。
- [`zhaozhao-blog/email-forwarder/`](zhaozhao-blog/email-forwarder/README.md)：Cloudflare Email Routing 多目标转发 Worker（通过 Secret `FORWARD_DESTINATIONS` 配置目标邮箱）。

## 本地快速启动

在 [`zhaozhao-blog/`](zhaozhao-blog/) 目录下执行：

```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run db:migrate:local
npm run dev
```

- 前台：<http://127.0.0.1:4321/>
- 后台：<http://127.0.0.1:4321/admin/>
- 健康检查：<http://127.0.0.1:4321/api/health>

## 常用校验命令

```powershell
npm run cf:typegen
npm run check
npm test
npm run build
npm run test:e2e
npm run test:a11y
npx wrangler deploy --dry-run
```

## 文档导航

- 应用说明：[zhaozhao-blog/README.md](zhaozhao-blog/README.md)
- 内容创作与后台指南：[zhaozhao-blog/AUTHORING.md](zhaozhao-blog/AUTHORING.md)
- 日常运维与恢复规范：[zhaozhao-blog/docs/CONTENT-MAINTENANCE.md](zhaozhao-blog/docs/CONTENT-MAINTENANCE.md)
- Cloudflare 原生部署手册：[zhaozhao-blog/docs/CLOUDFLARE-DEPLOYMENT.md](zhaozhao-blog/docs/CLOUDFLARE-DEPLOYMENT.md)
- 邮件转发 Worker 说明：[zhaozhao-blog/email-forwarder/README.md](zhaozhao-blog/email-forwarder/README.md)
- 前端重构设计存档：[zhaozhao-blog/docs/plans/frontend-redesign-plan.md](zhaozhao-blog/docs/plans/frontend-redesign-plan.md)
