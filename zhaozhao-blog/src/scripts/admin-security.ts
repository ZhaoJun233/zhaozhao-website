import { formatAdminError, readAdminJsonResponse } from "../lib/admin/http-client";

const section = document.querySelector<HTMLElement>("[data-admin-security]");

if (section) {
  const form = section.querySelector<HTMLFormElement>("[data-password-change-form]")!;
  const sendButton = section.querySelector<HTMLButtonElement>("[data-send-password-code]")!;
  const sendLabel = sendButton.querySelector("span");
  const codeStatus = section.querySelector<HTMLElement>("[data-password-code-status]")!;
  const formStatus = section.querySelector<HTMLElement>("[data-password-change-status]")!;
  const sourceBadge = section.querySelector<HTMLElement>("[data-password-source-badge]");
  const submitButton = form.querySelector<HTMLButtonElement>("button[type='submit']")!;
  let cooldownTimer: number | undefined;

  const setStatus = (el: HTMLElement, message: string, error = false) => {
    el.textContent = message;
    el.toggleAttribute("data-error", error);
  };

  const startCooldown = (seconds: number) => {
    if (cooldownTimer !== undefined) window.clearInterval(cooldownTimer);
    let remaining = Math.max(1, Math.round(seconds));
    sendButton.disabled = true;
    const render = () => {
      if (sendLabel) sendLabel.textContent = `${remaining} 秒后可重发`;
    };
    render();
    cooldownTimer = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(cooldownTimer);
        cooldownTimer = undefined;
        sendButton.disabled = false;
        if (sendLabel) sendLabel.textContent = "重新发送验证码";
        return;
      }
      render();
    }, 1_000);
  };

  sendButton.addEventListener("click", async () => {
    sendButton.disabled = true;
    setStatus(codeStatus, "正在向 zhao@zhao233.xyz 发送验证码…");
    try {
      const response = await fetch("/api/admin/password/code/", { method: "POST" });
      const result = await readAdminJsonResponse<{
        recipient?: string;
        expiresInSeconds?: number;
        cooldownSeconds?: number;
      }>(response, "验证码发送失败");
      if (!response.ok) throw new Error(formatAdminError(result, "验证码发送失败。"));
      const recipient = result.data?.recipient ?? "zhao@zhao233.xyz";
      const minutes = Math.max(1, Math.round((result.data?.expiresInSeconds ?? 600) / 60));
      setStatus(codeStatus, `验证码已发送至 ${recipient}，${minutes} 分钟内有效，请查收邮件。`);
      startCooldown(result.data?.cooldownSeconds ?? 60);
    } catch (error) {
      setStatus(codeStatus, error instanceof Error ? error.message : "验证码发送失败。", true);
      sendButton.disabled = false;
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const currentPassword = String(formData.get("currentPassword") ?? "");
    const code = String(formData.get("code") ?? "").trim();
    const newPassword = String(formData.get("newPassword") ?? "");
    const confirmPassword = String(formData.get("confirmPassword") ?? "");

    if (newPassword !== confirmPassword) {
      setStatus(formStatus, "两次输入的新密码不一致。", true);
      return;
    }

    submitButton.disabled = true;
    setStatus(formStatus, "正在验证邮箱验证码并更新密码…");
    try {
      const response = await fetch("/api/admin/password/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, code, newPassword, confirmPassword }),
      });
      const result = await readAdminJsonResponse<{ updated?: boolean; updatedAt?: string }>(
        response,
        "密码修改失败",
      );
      if (!response.ok) throw new Error(formatAdminError(result, "密码修改失败。"));
      form.reset();
      const updatedDate = result.data?.updatedAt?.slice(0, 10) ?? "";
      if (sourceBadge && updatedDate) {
        sourceBadge.textContent = `已启用自定义密码 · ${updatedDate}`;
        sourceBadge.classList.remove("admin-badge--muted");
      }
      setStatus(formStatus, "密码已更新生效，其他设备的后台会话已自动失效。");
      setStatus(codeStatus, "");
    } catch (error) {
      setStatus(formStatus, error instanceof Error ? error.message : "密码修改失败。", true);
    } finally {
      submitButton.disabled = false;
    }
  });
}
