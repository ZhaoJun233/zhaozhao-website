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

function formatForwardError(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export default {
  async email(message: ForwardableEmailMessage, env: EmailForwarderEnv): Promise<void> {
    const destinations = parseForwardDestinations(env.FORWARD_DESTINATIONS);
    const results = await Promise.allSettled(
      destinations.map((address) => message.forward(address)),
    );

    const failures: Array<{ address: string; reason: string }> = [];
    for (let index = 0; index < results.length; index += 1) {
      const outcome = results[index];
      if (outcome?.status === "rejected") {
        failures.push({
          address: destinations[index] ?? "unknown",
          reason: formatForwardError(outcome.reason),
        });
      }
    }

    if (failures.length === 0) return;

    const summary = failures
      .map((entry) => `${entry.address} (${entry.reason})`)
      .join("; ");

    if (failures.length === destinations.length) {
      throw new Error(`Email forwarding failed for all destinations: ${summary}`);
    }

    // Do not throw on partial failure: throwing re-triggers upstream Email Routing retries
    // and would cause duplicate deliveries to the destinations that already succeeded.
    console.error(
      `Email forwarding partially failed (${failures.length}/${destinations.length}): ${summary}`,
    );
  },
};
