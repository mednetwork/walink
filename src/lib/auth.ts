/**
 * Walink Super Admin Security & Authentication Layer
 * - HMAC-SHA256 Signed Session Tokens (Edge-compatible Web Crypto API)
 * - Timing-attack resistant credential verification
 * - In-memory IP-based brute-force protection & rate limiting
 */

export const ADMIN_COOKIE_NAME = "walink_admin_token";
export const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60; // 7 days

export type AdminPermission =
  | "merchants:view"
  | "merchants:manage"
  | "merchants:delete"
  | "billing:manage"
  | "stands:manage"
  | "outreach:manage"
  | "automations:manage"
  | "users:manage";

export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  "merchants:view",
  "merchants:manage",
  "merchants:delete",
  "billing:manage",
  "stands:manage",
  "outreach:manage",
  "automations:manage",
  "users:manage",
] as const;

export const STAFF_ASSIGNABLE_PERMISSIONS: readonly AdminPermission[] = [
  "merchants:view",
  "merchants:manage",
  "merchants:delete",
  "billing:manage",
  "stands:manage",
  "outreach:manage",
  "automations:manage",
] as const;

export type AdminSessionRole = "SUPER_ADMIN" | "STAFF";

export interface VerifiedAdminSession {
  username: string;
  role: AdminSessionRole;
  userId: string;
  name: string;
  permissions: AdminPermission[];
  tokenVersion: number;
  expiresAt: number;
}

export interface CreateAdminTokenInput {
  username: string;
  role?: AdminSessionRole;
  userId?: string;
  name?: string;
  permissions?: AdminPermission[];
  tokenVersion?: number;
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === "function"
    ? btoa(binary)
    : Buffer.from(bytes).toString("base64");
}

function decodeBase64Utf8(b64: string): string {
  if (typeof atob === "function") {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(b64, "base64").toString("utf-8");
}

interface RateLimitEntry {
  attempts: number;
  lockUntil: number;
  firstAttempt: number;
}

// In-memory sliding window rate limiter (bounded to prevent memory leaks)
const MAX_LOGIN_ATTEMPT_ENTRIES = 5_000;
const loginAttempts = new Map<string, RateLimitEntry>();

function setLoginAttemptEntry(ip: string, entry: RateLimitEntry): void {
  if (loginAttempts.has(ip)) {
    loginAttempts.delete(ip);
  }
  while (loginAttempts.size >= MAX_LOGIN_ATTEMPT_ENTRIES) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    loginAttempts.delete(oldestKey);
  }
  loginAttempts.set(ip, entry);
}

// Clean up stale rate limit entries periodically (every 10 minutes), Edge-safe unref
if (typeof setInterval !== "undefined") {
  const timer = setInterval(() => {
    const now = Date.now();
    loginAttempts.forEach((entry, ip) => {
      if (now > entry.lockUntil && now - entry.firstAttempt > 15 * 60 * 1000) {
        loginAttempts.delete(ip);
      }
    });
  }, 10 * 60 * 1000);
  if (typeof (timer as { unref?: () => void })?.unref === "function") {
    (timer as { unref: () => void }).unref();
  }
}

/**
 * Check if an IP address is currently locked out from login attempts
 */
export function checkRateLimit(ip: string): {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const entry = loginAttempts.get(ip);

  if (!entry) {
    return { allowed: true, remainingAttempts: 5, retryAfterSeconds: 0 };
  }

  // If currently locked
  if (entry.lockUntil > now) {
    const retryAfterSeconds = Math.ceil((entry.lockUntil - now) / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  // If previous window expired (older than 15 minutes)
  if (now - entry.firstAttempt > 15 * 60 * 1000) {
    loginAttempts.delete(ip);
    return { allowed: true, remainingAttempts: 5, retryAfterSeconds: 0 };
  }

  const remaining = Math.max(0, 5 - entry.attempts);
  return {
    allowed: remaining > 0,
    remainingAttempts: remaining,
    retryAfterSeconds: 0,
  };
}

/**
 * Record a failed login attempt for an IP
 */
export function recordFailedAttempt(ip: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  let entry = loginAttempts.get(ip);

  if (!entry || now - entry.firstAttempt > 15 * 60 * 1000) {
    entry = { attempts: 1, lockUntil: 0, firstAttempt: now };
  } else {
    entry.attempts += 1;
  }

  if (entry.attempts >= 5) {
    // Lock out for 15 minutes
    entry.lockUntil = now + 15 * 60 * 1000;
    setLoginAttemptEntry(ip, entry);
    return { locked: true, remainingAttempts: 0, retryAfterSeconds: 15 * 60 };
  }

  setLoginAttemptEntry(ip, entry);
  return {
    locked: false,
    remainingAttempts: 5 - entry.attempts,
    retryAfterSeconds: 0,
  };
}

/**
 * Reset failed attempts upon successful login
 */
export function resetFailedAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

/**
 * Helper to convert ArrayBuffer or Uint8Array to hex string
 */
function bufferToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Constant-time string comparison (Edge-compatible) without length early-return.
 */
export function timingSafeCompare(a: string, b: string): boolean {
  const strA = String(a);
  const strB = String(b);
  const maxLen = Math.max(strA.length, strB.length);
  let result = strA.length ^ strB.length;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    result |= codeA ^ codeB;
  }
  return result === 0;
}

const EDGE_DEV_SECRET_SYM = Symbol.for("walink.edge.dev.session.secret");

function resolveSessionSecret(explicitSecret?: string): string | null {
  const candidate = (explicitSecret || process.env.ADMIN_SESSION_SECRET || "").trim();
  if (candidate.length > 0) {
    return candidate;
  }
  if (process.env.NODE_ENV === "production") {
    return null;
  }
  const store = globalThis as Record<symbol, string | undefined>;
  if (!store[EDGE_DEV_SECRET_SYM]) {
    store[EDGE_DEV_SECRET_SYM] = `dev-${bufferToHex(crypto.getRandomValues(new Uint8Array(16)))}`;
  }
  return store[EDGE_DEV_SECRET_SYM] as string;
}

/**
 * Get the secret key as a CryptoKey for HMAC-SHA256
 */
async function getCryptoKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  return await crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Compute HMAC-SHA256 signature
 */
async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await getCryptoKey(secret);
  const encoder = new TextEncoder();
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(data)
  );
  return bufferToHex(signatureBuffer);
}

/**
 * Create a signed admin session token (Edge-compatible Web Crypto HMAC-SHA256).
 * Supports both primary SUPER_ADMIN and RBAC STAFF users with tokenVersion revocation.
 */
export async function createAdminToken(
  input: string | CreateAdminTokenInput,
  secret?: string
): Promise<string> {
  const resolvedSecret = resolveSessionSecret(secret);
  if (!resolvedSecret) {
    throw new Error("ADMIN_SESSION_SECRET environment variable is required in production.");
  }
  const now = Date.now();
  const expiresAt = now + SESSION_DURATION_SECONDS * 1000;
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(8)));

  const normalized: CreateAdminTokenInput =
    typeof input === "string"
      ? {
          username: input,
          role: "SUPER_ADMIN",
          userId: "root",
          name: "Super Admin",
          permissions: [...ALL_ADMIN_PERMISSIONS],
          tokenVersion: 1,
        }
      : input;

  const role: AdminSessionRole =
    normalized.role === "STAFF" ? "STAFF" : "SUPER_ADMIN";
  const permissions: AdminPermission[] =
    role === "SUPER_ADMIN"
      ? [...ALL_ADMIN_PERMISSIONS]
      : (normalized.permissions || []).filter((p): p is AdminPermission =>
          STAFF_ASSIGNABLE_PERMISSIONS.includes(p)
        );

  const payloadObj = {
    v: 2,
    u: normalized.username,
    r: role,
    id: normalized.userId || (role === "SUPER_ADMIN" ? "root" : ""),
    n: normalized.name || normalized.username,
    p: permissions,
    tv: Math.max(1, Number(normalized.tokenVersion) || 1),
    iat: now,
    exp: expiresAt,
    nc: nonce,
  };

  const encodedPayload = encodeBase64Utf8(JSON.stringify(payloadObj));
  const signature = await hmacSign(resolvedSecret, encodedPayload);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verify a signed admin session token (Edge-compatible).
 * Preserves 100% backward compatibility with legacy SUPER_ADMIN tokens.
 */
export async function verifyAdminToken(
  token: string,
  secret?: string
): Promise<VerifiedAdminSession | null> {
  try {
    if (!token || typeof token !== "string") return null;
    const resolvedSecret = resolveSessionSecret(secret);
    if (!resolvedSecret) return null;

    const parts = token.split(".");
    if (parts.length !== 2) return null;

    const [encodedPayload, signature] = parts;
    const expectedSignature = await hmacSign(resolvedSecret, encodedPayload);

    // Constant-time check on signature
    if (!timingSafeCompare(signature, expectedSignature)) {
      return null;
    }

    const payloadStr = decodeBase64Utf8(encodedPayload);

    // New v2 JSON payload
    if (payloadStr.startsWith("{")) {
      const rawParsed: unknown = JSON.parse(payloadStr);
      if (
        !rawParsed ||
        typeof rawParsed !== "object" ||
        Array.isArray(rawParsed)
      ) {
        return null;
      }
      const parsed = rawParsed as Record<string, unknown>;
      const u = typeof parsed.u === "string" ? parsed.u : "";
      const exp = typeof parsed.exp === "number" ? parsed.exp : NaN;
      if (!u || Number.isNaN(exp) || Date.now() > exp) {
        return null;
      }
      const role: AdminSessionRole =
        parsed.r === "STAFF" ? "STAFF" : "SUPER_ADMIN";
      const permissions: AdminPermission[] =
        role === "SUPER_ADMIN"
          ? [...ALL_ADMIN_PERMISSIONS]
          : Array.isArray(parsed.p)
            ? parsed.p.filter((item): item is AdminPermission =>
                typeof item === "string" &&
                STAFF_ASSIGNABLE_PERMISSIONS.includes(item as AdminPermission)
              )
            : [];

      return {
        username: u,
        role,
        userId:
          typeof parsed.id === "string" && parsed.id
            ? parsed.id
            : role === "SUPER_ADMIN"
              ? "root"
              : "",
        name: typeof parsed.n === "string" && parsed.n ? parsed.n : u,
        permissions,
        tokenVersion: Math.max(1, Number(parsed.tv) || 1),
        expiresAt: exp,
      };
    }

    // Legacy v1 SUPER_ADMIN token: "username:now:expiresAt:nonce"
    const [username, , expiresAtStr] = payloadStr.split(":");
    const expiresAt = parseInt(expiresAtStr, 10);

    if (!username || isNaN(expiresAt) || Date.now() > expiresAt) {
      return null;
    }

    return {
      username,
      role: "SUPER_ADMIN",
      userId: "root",
      name: "Super Admin",
      permissions: [...ALL_ADMIN_PERMISSIONS],
      tokenVersion: 1,
      expiresAt,
    };
  } catch {
    return null;
  }
}

// ==========================================
// Merchant Store Session Auth (Phase 63)
// ==========================================

export type StoreSessionRole = "OWNER" | "BRANCH_STAFF" | "STAFF";

export interface StoreSessionPayload {
  slug: string;
  role: StoreSessionRole;
  branchId?: string;
  branchName?: string;
  staffName?: string;
  expiresAt: number;
}

export function getStoreSessionCookieName(slug: string): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `walink_store_session_${safeSlug}`;
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToUtf8(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  if (typeof atob === "function") {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, "base64").toString("utf8");
}

/**
 * Create a signed HMAC-SHA256 session token for a merchant store (OWNER, BRANCH_STAFF, or STAFF).
 */
export async function createStoreSessionToken(
  payload: Omit<StoreSessionPayload, "expiresAt">,
  secret?: string
): Promise<string> {
  const resolvedSecret = resolveSessionSecret(secret);
  if (!resolvedSecret) {
    throw new Error("ADMIN_SESSION_SECRET environment variable is required in production.");
  }
  const expiresAt = Date.now() + SESSION_DURATION_SECONDS * 1000;
  const fullPayload: StoreSessionPayload = {
    ...payload,
    expiresAt,
  };
  const encodedPayload = utf8ToBase64Url(JSON.stringify(fullPayload));
  const signature = await hmacSign(resolvedSecret, encodedPayload);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verify a store session token and confirm it matches the requested merchant slug.
 */
export async function verifyStoreSessionToken(
  token: string,
  expectedSlug: string,
  secret?: string
): Promise<StoreSessionPayload | null> {
  try {
    if (!token || typeof token !== "string") return null;
    const resolvedSecret = resolveSessionSecret(secret);
    if (!resolvedSecret) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;

    const [encodedPayload, signature] = parts;
    const expectedSignature = await hmacSign(
      resolvedSecret,
      encodedPayload
    );

    if (!timingSafeCompare(signature, expectedSignature)) {
      return null;
    }

    const parsed = JSON.parse(base64UrlToUtf8(encodedPayload)) as Partial<StoreSessionPayload>;
    if (
      !parsed ||
      typeof parsed.slug !== "string" ||
      parsed.slug !== expectedSlug ||
      typeof parsed.expiresAt !== "number" ||
      Date.now() > parsed.expiresAt
    ) {
      return null;
    }

    if (
      parsed.role !== "OWNER" &&
      parsed.role !== "BRANCH_STAFF" &&
      parsed.role !== "STAFF"
    ) {
      return null;
    }

    return {
      slug: parsed.slug,
      role: parsed.role,
      branchId: typeof parsed.branchId === "string" ? parsed.branchId : undefined,
      branchName: typeof parsed.branchName === "string" ? parsed.branchName : undefined,
      staffName: typeof parsed.staffName === "string" ? parsed.staffName : undefined,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

/**
 * Read and verify the store session cookie from Next.js cookies/requestCookies.
 */
export async function getStoreSessionFromCookies(
  cookieStore: { get(name: string): { value: string } | undefined },
  slug: string
): Promise<StoreSessionPayload | null> {
  const cookie = cookieStore.get(getStoreSessionCookieName(slug));
  if (!cookie?.value) return null;
  return verifyStoreSessionToken(cookie.value, slug);
}

/**
 * Verifies the Super Admin HttpOnly session cookie from a NextRequest-like object.
 * Strictly requires SUPER_ADMIN role (never accepts STAFF tokens).
 * Note: For Node.js API routes requiring live DB revocation checks, prefer requireAdminAccess(req, "SUPER_ADMIN").
 */
export async function requireSuperAdmin(req: {
  cookies: { get(name: string): { value: string } | undefined };
}): Promise<boolean> {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!token) return false;
  const session = await verifyAdminToken(token);
  return Boolean(session && session.role === "SUPER_ADMIN");
}
