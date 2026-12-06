/**
 * Email Routing 多目标转发 Worker。
 * 收到域名邮件后，并发转发到 Env/Secret `FORWARD_DESTINATIONS` 中配置的已验证邮箱。
 */

export interface ForwardableEmailMessage {
  from: string;
  to: string;
  forward(rcptTo: string): Promise<void>;
}

export interface EmailForwarderEnv {
  FORWARD_DESTINATIONS?: string;
}

const BASIC_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseForwardDestinations(raw: string | undefined): string[] {
  const entries = (raw ?? "")
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    throw new Error(
      "Missing FORWARD_DESTINATIONS secret/env: provide one or more comma-separated verified destination email addresses.",
    );
  }

  const seen = new Set<string>();
  const destinations: string[] = [];

  for (const address of entries) {
    if (!BASIC_EMAIL_PATTERN.test(address)) {
      throw new Error(`Invalid destination email in FORWARD_DESTINATIONS: "${address}".`);
    }
    const normalized = address.toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      destinations.push(address);
    }
  }

  return destinations;
}

export default {
  async email(message: ForwardableEmailMessage, env: EmailForwarderEnv): Promise<void> {
    const destinations = parseForwardDestinations(env.FORWARD_DESTINATIONS);
    await Promise.all(destinations.map((address) => message.forward(address)));
  },
};
