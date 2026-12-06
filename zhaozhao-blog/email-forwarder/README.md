# zhaozhao-email-forwarder

Cloudflare Email Routing 的多目标转发 Worker：把域名邮箱（例如 `zhao@zhao233.xyz`）的来信并发转发到多个已在 Cloudflare 完成验证的目标邮箱。

## 配置转发目标（Secret）

本 Worker 通过 Cloudflare Secret `FORWARD_DESTINATIONS` 读取目标邮箱列表（使用逗号、分号或换行分隔，支持多个地址），仓库源码中不硬编码真实收件地址。

设置 Secret：

```powershell
npx wrangler secret put FORWARD_DESTINATIONS -c wrangler.jsonc
```

输入示例（请替换为实际已在 Cloudflare Email Routing 验证的邮箱）：

```text
primary@example.com,backup@example.org
```

## 部署

在 `zhaozhao-blog/email-forwarder/` 目录下执行 dry-run 预检与部署：

```powershell
npx wrangler deploy --dry-run -c wrangler.jsonc
npx wrangler deploy -c wrangler.jsonc
```

也可直接调用上层主站已安装的 Wrangler：

```powershell
node ..\node_modules\wrangler\bin\wrangler.js deploy -c wrangler.jsonc
```

## 注意事项

- 转发目标必须先在 Cloudflare Email Routing 的 Destination Addresses 中完成验证，否则 `message.forward()` 会拒绝报错。Worker 使用 `Promise.allSettled` 等待全部目标落定：部分目标失败时会通过 `console.error` 记录失败详情（避免抛错触发上游重试导致已成功目标重复收信），全部目标均失败时抛出汇总错误。
- 一个自定义规则只能指向一个目标或一个 Worker；要同时转发到多个邮箱，必须走这个 Worker。
- catch-all 规则在 Cloudflare 控制台仅支持 forward 到单个已验证目标邮箱（或丢弃），不能直接绑定 Worker。
