import {
  createHmac,
  pbkdf2Sync,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { type AdminSession, createAdminSession, verifyAdminPassword } from "./auth";

export const ADMIN_VERIFICATION_EMAIL = "zhao@zhao233.xyz";
const PASSWORD_CHANGE_PURPOSE = "password_change";
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEYLEN = 32;
const DEFAULT_CODE_TTL_MS = 10 * 60 * 1_000;
const DEFAULT_CODE_COOLDOWN_MS = 60 * 1_000;
const DEFAULT_MAX_CODE_ATTEMPTS = 5;

function codeDigest(
  code: string,
  secret = process.env.ADMIN_SESSION_SECRET ?? "local-development-session-secret",
): string {
  return createHmac("sha256", secret)
    .update(`${PASSWORD_CHANGE_PURPOSE}:${code}`, "utf8")
    .digest("hex");
}

function constantTimeHexEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function hashAdminPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, "sha256").toString(
    "hex",
  );
  return `pbkdf2$sha256$${PBKDF2_ITERATIONS}$${salt}$${derived}`;
}

export function verifyAdminPasswordHash(candidate: string, encoded: string): boolean {
  if (!candidate || !encoded) return false;
  const parts = encoded.split("$");
  if (parts.length !== 5 || parts[0] !== "pbkdf2" || parts[1] !== "sha256") return false;
  const iterations = Number.parseInt(parts[2] ?? "", 10);
  const salt = parts[3] ?? "";
  const expectedHex = parts[4] ?? "";
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 500_000 || !salt) {
    return false;
  }
  const expectedBytes = Buffer.from(expectedHex, "hex");
  if (expectedBytes.length !== PBKDF2_KEYLEN) return false;
  const derived = pbkdf2Sync(candidate, salt, iterations, expectedBytes.length, "sha256");
  return timingSafeEqual(derived, expectedBytes);
}

export async function getStoredAdminCredential(
  database: D1Database,
): Promise<{ passwordHash: string; updatedAt: string } | null> {
  try {
    const row = await database
      .withSession("first-primary")
      .prepare("SELECT password_hash, updated_at FROM admin_credentials WHERE id = 1")
      .first<{ password_hash: string; updated_at: string }>();
    if (!row) return null;
    return { passwordHash: row.password_hash, updatedAt: row.updated_at };
  } catch (error) {
    if (error instanceof Error && /no such table:\s*admin_credentials/i.test(error.message)) {
      return null;
    }
    throw error;
  }
}

export async function hasConfiguredAdminPassword(
  database: D1Database,
  envPassword?: string,
): Promise<boolean> {
  if (envPassword?.trim()) return true;
  return Boolean(await getStoredAdminCredential(database));
}

export async function verifyEffectiveAdminPassword(
  database: D1Database,
  candidate: string,
  envPassword?: string,
): Promise<boolean> {
  if (!candidate) return false;
  const stored = await getStoredAdminCredential(database);
  if (stored) {
    return verifyAdminPasswordHash(candidate, stored.passwordHash);
  }
  return verifyAdminPassword(candidate, envPassword ?? "");
}

export type CreatePasswordCodeResult =
  | {
      ok: true;
      id: string;
      code: string;
      recipient: string;
      expiresAt: string;
      expiresInSeconds: number;
      cooldownSeconds: number;
    }
  | {
      ok: false;
      cooldownRemainingSeconds: number;
    };

export async function createPasswordChangeCode(
  database: D1Database,
  options: {
    recipient?: string;
    secret?: string;
    now?: Date;
    ttlMs?: number;
    cooldownMs?: number;
  } = {},
): Promise<CreatePasswordCodeResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const ttlMs = options.ttlMs ?? DEFAULT_CODE_TTL_MS;
  const cooldownMs = options.cooldownMs ?? DEFAULT_CODE_COOLDOWN_MS;
  const recipient = options.recipient?.trim() || ADMIN_VERIFICATION_EMAIL;
  const session = database.withSession("first-primary");

  const latest = await session
    .prepare(
      `SELECT created_at FROM admin_email_codes
       WHERE purpose = ? AND consumed_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(PASSWORD_CHANGE_PURPOSE, nowIso)
    .first<{ created_at: string }>();

  if (latest) {
    const elapsedMs = now.getTime() - new Date(latest.created_at).getTime();
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      return {
        ok: false,
        cooldownRemainingSeconds: Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1_000)),
      };
    }
  }

  const id = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  const digest = codeDigest(code, options.secret);

  await session.batch([
    session
      .prepare(
        "DELETE FROM admin_email_codes WHERE purpose = ? AND (consumed_at IS NOT NULL OR expires_at <= ?)",
      )
      .bind(PASSWORD_CHANGE_PURPOSE, nowIso),
    session
      .prepare(
        "UPDATE admin_email_codes SET consumed_at = ? WHERE purpose = ? AND consumed_at IS NULL",
      )
      .bind(nowIso, PASSWORD_CHANGE_PURPOSE),
    session
      .prepare(
        `INSERT INTO admin_email_codes (id, purpose, recipient, code_digest, attempts, created_at, expires_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(id, PASSWORD_CHANGE_PURPOSE, recipient, digest, nowIso, expiresAt),
  ]);

  return {
    ok: true,
    id,
    code,
    recipient,
    expiresAt,
    expiresInSeconds: Math.round(ttlMs / 1_000),
    cooldownSeconds: Math.round(cooldownMs / 1_000),
  };
}

export async function deletePasswordChangeCode(database: D1Database, id: string): Promise<void> {
  await database.prepare("DELETE FROM admin_email_codes WHERE id = ?").bind(id).run();
}

export type VerifyPasswordCodeResult =
  { ok: true } | { ok: false; reason: "missing" | "expired" | "locked" | "invalid" };

export async function verifyAndConsumePasswordChangeCode(
  database: D1Database,
  options: {
    code: string;
    secret?: string;
    now?: Date;
    maxAttempts?: number;
  },
): Promise<VerifyPasswordCodeResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_CODE_ATTEMPTS;
  const session = database.withSession("first-primary");

  const row = await session
    .prepare(
      `SELECT id, code_digest, attempts, expires_at FROM admin_email_codes
       WHERE purpose = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(PASSWORD_CHANGE_PURPOSE)
    .first<{ id: string; code_digest: string; attempts: number; expires_at: string }>();

  if (!row) return { ok: false, reason: "missing" };
  if (row.expires_at <= nowIso) {
    await session
      .prepare("UPDATE admin_email_codes SET consumed_at = ? WHERE id = ?")
      .bind(nowIso, row.id)
      .run();
    return { ok: false, reason: "expired" };
  }
  if (row.attempts >= maxAttempts) {
    return { ok: false, reason: "locked" };
  }

  const candidateDigest = codeDigest(options.code.trim(), options.secret);
  if (!constantTimeHexEqual(candidateDigest, row.code_digest)) {
    const nextAttempts = row.attempts + 1;
    await session
      .prepare("UPDATE admin_email_codes SET attempts = ? WHERE id = ?")
      .bind(nextAttempts, row.id)
      .run();
    return { ok: false, reason: nextAttempts >= maxAttempts ? "locked" : "invalid" };
  }

  await session
    .prepare("UPDATE admin_email_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL")
    .bind(nowIso, row.id)
    .run();

  return { ok: true };
}

export async function updateAdminPasswordAndRotateSessions(
  database: D1Database,
  options: {
    newPassword: string;
    secret?: string;
    now?: Date;
  },
): Promise<{ session: AdminSession; updatedAt: string }> {
  const now = options.now ?? new Date();
  const updatedAt = now.toISOString();
  const passwordHash = hashAdminPassword(options.newPassword);

  await database.batch([
    database
      .prepare(
        `INSERT INTO admin_credentials (id, password_hash, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at`,
      )
      .bind(passwordHash, updatedAt),
    database.prepare("DELETE FROM admin_sessions"),
  ]);

  const session = await createAdminSession(database, now, undefined, options.secret);
  return { session, updatedAt };
}
