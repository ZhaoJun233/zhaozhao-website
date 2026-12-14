import type { AdminMessage } from "./database/message-repository";

const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "233昭博客 <zhao@zhao233.xyz>";
const DEFAULT_TO = "zhao@zhao233.xyz";

export interface GuestbookNotificationConfig {
  apiKey?: string;
  from?: string;
  to?: string;
  siteUrl?: string;
}

export interface NotificationResult {
  sent: boolean;
  skipped?: boolean;
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeHeaderLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function parseRecipients(raw: string | undefined): string[] {
  const source = raw?.trim() || DEFAULT_TO;
  return source
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeAdminUrl(siteUrl: string | undefined): string {
  const base = (siteUrl?.trim() || "https://zhao233.xyz").replace(/\/+$/, "");
  return `${base}/admin/messages/`;
}

export function buildGuestbookNotificationPayload(
  message: AdminMessage,
  config: Omit<GuestbookNotificationConfig, "apiKey">,
) {
  const from = sanitizeHeaderLine(config.from?.trim() || DEFAULT_FROM);
  const to = parseRecipients(config.to);
  const safeName = sanitizeHeaderLine(message.name);
  const adminUrl = normalizeAdminUrl(config.siteUrl);
  const subject = `[zhao233.xyz] 新留言待审核：${safeName}`;

  const textLines = [
    "博客收到一条新的留言，当前状态为待审核：",
    "",
    `昵称：${message.name}`,
    ...(message.email ? [`邮箱：${message.email}`] : []),
    ...(message.website ? [`网址：${message.website}`] : []),
    `时间：${message.createdAt}`,
    "",
    "留言内容：",
    message.content,
    "",
    `前往后台审核：${adminUrl}`,
  ];

  const html = [
    "<p>博客收到一条新的留言，当前状态为<strong>待审核</strong>：</p>",
    "<ul>",
    `<li><strong>昵称</strong>：${escapeHtml(message.name)}</li>`,
    ...(message.email ? [`<li><strong>邮箱</strong>：${escapeHtml(message.email)}</li>`] : []),
    ...(message.website ? [`<li><strong>网址</strong>：${escapeHtml(message.website)}</li>`] : []),
    `<li><strong>时间</strong>：${escapeHtml(message.createdAt)}</li>`,
    "</ul>",
    `<blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid #2b6cb0;background:#f7fafc;white-space:pre-wrap;">${escapeHtml(message.content)}</blockquote>`,
    `<p><a href="${escapeHtml(adminUrl)}">前往后台审核留言</a></p>`,
  ].join("");

  return {
    from,
    to,
    ...(message.email ? { reply_to: sanitizeHeaderLine(message.email) } : {}),
    subject,
    text: textLines.join("\n"),
    html,
  };
}

/**
 * 通过 Resend API 发送新留言通知邮件。
 * 未配置 RESEND_API_KEY 时静默跳过；网络或上游异常返回失败状态，不向主流程抛错。
 */
export async function sendGuestbookNotification(
  message: AdminMessage,
  config: GuestbookNotificationConfig,
  fetcher: typeof fetch = fetch,
): Promise<NotificationResult> {
  const apiKey = config.apiKey?.trim();
  if (!apiKey) return { sent: false, skipped: true };

  const payload = buildGuestbookNotificationPayload(message, config);
  if (payload.to.length === 0) return { sent: false, skipped: true };

  try {
    const response = await fetcher(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "idempotency-key": `guestbook-${message.id}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      return { sent: false, error: `resend_http_${response.status}` };
    }
    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error: error instanceof Error ? error.message : "unknown_error",
    };
  }
}

export interface PasswordChangeCodeEmailInput {
  id: string;
  code: string;
  recipient: string;
  expiresMinutes: number;
  apiKey?: string;
  from?: string;
  siteUrl?: string;
}

export function buildPasswordChangeCodePayload(
  input: Omit<PasswordChangeCodeEmailInput, "apiKey" | "id">,
) {
  const from = sanitizeHeaderLine(input.from?.trim() || DEFAULT_FROM);
  const to = [sanitizeHeaderLine(input.recipient)];
  const siteHost = (input.siteUrl?.trim() || "https://zhao233.xyz")
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  const subject = `[${siteHost}] 后台密码修改验证码：${input.code}`;

  const text = [
    "你正在修改博客后台管理员密码。",
    "",
    `本次邮箱验证码：${input.code}`,
    `有效期：${input.expiresMinutes} 分钟（仅可使用一次）`,
    "",
    "如非本人操作，请忽略此邮件并尽快检查后台登录状态。",
  ].join("\n");

  const html = [
    "<p>你正在修改博客后台管理员密码。</p>",
    `<p style="margin:16px 0;font-size:28px;font-weight:700;letter-spacing:6px;font-family:monospace;color:#1a365d;">${escapeHtml(input.code)}</p>`,
    `<p>验证码 <strong>${input.expiresMinutes} 分钟</strong>内有效，仅可使用一次。</p>`,
    '<p style="color:#718096;font-size:13px;">如非本人操作，请忽略此邮件并尽快检查后台登录状态。</p>',
  ].join("");

  return { from, to, subject, text, html };
}

export async function sendPasswordChangeCodeEmail(
  input: PasswordChangeCodeEmailInput,
  fetcher: typeof fetch = fetch,
): Promise<NotificationResult> {
  const apiKey = input.apiKey?.trim();
  if (!apiKey) return { sent: false, skipped: true };

  const payload = buildPasswordChangeCodePayload(input);
  try {
    const response = await fetcher(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "idempotency-key": `password-code-${input.id}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      return { sent: false, error: `resend_http_${response.status}` };
    }
    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error: error instanceof Error ? error.message : "unknown_error",
    };
  }
}
