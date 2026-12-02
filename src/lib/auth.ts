/**
 * Walink Super Admin Security & Authentication Layer
 * - HMAC-SHA256 Signed Session Tokens (Edge-compatible Web Crypto API)
 * - Timing-attack resistant credential verification
 * - In-memory IP-based brute-force protection & rate limiting
 */

export const ADMIN_COOKIE_NAME = "walink_admin_token";
export const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60; // 7 days

interface RateLimitEntry {
  attempts: number;
  lockUntil: number;
  firstAttempt: number;
}

// In-memory sliding window rate limiter
const loginAttempts = new Map<string, RateLimitEntry>();

// Clean up stale rate limit entries periodically (every 10 minutes)
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    loginAttempts.forEach((entry, ip) => {
      if (now > entry.lockUntil && now - entry.firstAttempt > 15 * 60 * 1000) {
        loginAttempts.delete(ip);
      }
    });
  }, 10 * 60 * 1000);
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
    loginAttempts.set(ip, entry);
    return { locked: true, remainingAttempts: 0, retryAfterSeconds: 15 * 60 };
  }

  loginAttempts.set(ip, entry);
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
 * Create a signed admin session token
 */
export async function createAdminToken(
  username: string,
  secret?: string
): Promise<string> {
  const resolvedSecret = resolveSessionSecret(secret);
  if (!resolvedSecret) {
    throw new Error("ADMIN_SESSION_SECRET environment variable is required in production.");
  }
  const now = Date.now();
  const expiresAt = now + SESSION_DURATION_SECONDS * 1000;
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(8)));
  const payloadStr = `${username}:${now}:${expiresAt}:${nonce}`;
  const encodedPayload = typeof btoa === "function"
    ? btoa(payloadStr)
    : Buffer.from(payloadStr).toString("base64");

  const signature = await hmacSign(resolvedSecret, encodedPayload);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verify a signed admin session token (returns username if valid, null if invalid/expired)
 */
export async function verifyAdminToken(
  token: string,
  secret?: string
): Promise<{ username: string; expiresAt: number } | null> {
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

    const payloadStr = typeof atob === "function"
      ? atob(encodedPayload)
      : Buffer.from(encodedPayload, "base64").toString("utf-8");

    const [username, , expiresAtStr] = payloadStr.split(":");
    const expiresAt = parseInt(expiresAtStr, 10);

    if (isNaN(expiresAt) || Date.now() > expiresAt) {
      return null; // Expired
    }

    return { username, expiresAt };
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
 */
export async function requireSuperAdmin(req: {
  cookies: { get(name: string): { value: string } | undefined };
}): Promise<boolean> {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!token) return false;
  const session = await verifyAdminToken(token);
  return Boolean(session);
}
