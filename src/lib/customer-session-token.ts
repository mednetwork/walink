/**
 * Edge-compatible signed session tokens for the Unified Multi-Store Customer Wallet.
 * Zero Node-only imports so Next.js Middleware (Edge) and API Route Handlers can share it.
 */

export const CUSTOMER_COOKIE_NAME = "walink_cust_session";
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60; // 180 days
export const BOOTSTRAP_TOKEN_TTL_SECONDS = 10 * 60; // 10 minutes

export interface CustomerSessionPayload {
  phone: string;
  iat: number;
  exp: number;
}

const DEV_CUST_SECRET_SYM = Symbol.for("walink.customer.dev.session.secret");

async function deriveHmacKey(secret: string, context: string): Promise<Uint8Array | null> {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(trimmed),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const derived = await crypto.subtle.sign("HMAC", baseKey, encoder.encode(context));
  return new Uint8Array(derived);
}

async function getSigningKeyBytes(context = "walink-customer-session-v1"): Promise<Uint8Array | null> {
  const explicit = process.env.CUSTOMER_SESSION_SECRET?.trim();
  if (explicit) {
    return new TextEncoder().encode(explicit);
  }
  const fallbackBase = (process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET || "").trim();
  if (fallbackBase) {
    return deriveHmacKey(fallbackBase, context);
  }
  if (process.env.NODE_ENV === "production") {
    return null;
  }
  const store = globalThis as Record<symbol, Uint8Array | undefined>;
  if (!store[DEV_CUST_SECRET_SYM]) {
    store[DEV_CUST_SECRET_SYM] = crypto.getRandomValues(new Uint8Array(32));
  }
  return store[DEV_CUST_SECRET_SYM] as Uint8Array;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .split("+")
    .join("-")
    .split("/")
    .join("_")
    .split("=")
    .join("");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function signData(data: string, context = "walink-customer-session-v1"): Promise<Uint8Array | null> {
  const keyBytes = await getSigningKeyBytes(context);
  if (!keyBytes) {
    return null;
  }
  const encoder = new TextEncoder();
  const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuffer).set(keyBytes);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(sig);
}

/**
 * Create an HMAC-SHA256 signed session token for a normalized customer phone.
 */
export async function createCustomerSessionToken(phone: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + CUSTOMER_SESSION_MAX_AGE_SECONDS;
  const nonceBytes = crypto.getRandomValues(new Uint8Array(8));
  const nonce = toBase64Url(nonceBytes);
  const rawPayload = `${phone}|${now}|${exp}|${nonce}`;
  const encodedPayload = toBase64Url(new TextEncoder().encode(rawPayload));
  const sigBytes = await signData(encodedPayload);
  if (!sigBytes) {
    throw new Error("CUSTOMER_SESSION_SECRET or ADMIN_SESSION_SECRET is required in production.");
  }
  return `${encodedPayload}.${toBase64Url(sigBytes)}`;
}

/**
 * Create a short-lived, server-signed bootstrap token bound strictly to a passSerial.
 */
export async function signPassBootstrapToken(passSerial: string): Promise<string | null> {
  const cleanSerial = passSerial.trim();
  if (!cleanSerial) return null;
  const now = Math.floor(Date.now() / 1000);
  const exp = now + BOOTSTRAP_TOKEN_TTL_SECONDS;
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(8)));
  const rawPayload = `boot|${cleanSerial}|${exp}|${nonce}`;
  const encodedPayload = toBase64Url(new TextEncoder().encode(rawPayload));
  const sigBytes = await signData(encodedPayload, "walink-pass-bootstrap-v1");
  if (!sigBytes) return null;
  return `${encodedPayload}.${toBase64Url(sigBytes)}`;
}

/**
 * Verify a short-lived server-signed bootstrap token for a specific passSerial.
 */
export async function verifyPassBootstrapToken(
  token: string | undefined | null,
  expectedPassSerial: string
): Promise<boolean> {
  if (!token || typeof token !== "string" || !expectedPassSerial) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return false;

  const providedSig = fromBase64Url(encodedSig);
  const expectedSig = await signData(encodedPayload, "walink-pass-bootstrap-v1");
  if (!providedSig || !expectedSig || !constantTimeEqualBytes(providedSig, expectedSig)) {
    return false;
  }

  const payloadBytes = fromBase64Url(encodedPayload);
  if (!payloadBytes) return false;
  try {
    const decoded = new TextDecoder().decode(payloadBytes);
    const segments = decoded.split("|");
    if (segments.length !== 4 || segments[0] !== "boot") return false;
    const [, tokenSerial, expStr] = segments;
    const exp = Number.parseInt(expStr, 10);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(exp) || exp < now) return false;
    return tokenSerial === expectedPassSerial.trim();
  } catch {
    return false;
  }
}

/**
 * Verify and decode an HMAC-SHA256 signed customer session token.
 * Uses constant-time byte-length + content comparison.
 */
export async function verifyCustomerSessionToken(
  token: string | undefined | null
): Promise<CustomerSessionPayload | null> {
  if (!token || typeof token !== "string") {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) {
    return null;
  }

  const providedSig = fromBase64Url(encodedSig);
  if (!providedSig) {
    return null;
  }

  const expectedSig = await signData(encodedPayload);
  if (!expectedSig || !constantTimeEqualBytes(providedSig, expectedSig)) {
    return null;
  }

  const payloadBytes = fromBase64Url(encodedPayload);
  if (!payloadBytes) {
    return null;
  }

  try {
    const decoded = new TextDecoder().decode(payloadBytes);
    const segments = decoded.split("|");
    if (segments.length !== 4) {
      return null;
    }
    const [phone, iatStr, expStr] = segments;
    const iat = Number.parseInt(iatStr, 10);
    const exp = Number.parseInt(expStr, 10);
    const now = Math.floor(Date.now() / 1000);

    if (!phone || !Number.isFinite(iat) || !Number.isFinite(exp) || exp < now) {
      return null;
    }
    return { phone, iat, exp };
  } catch {
    return null;
  }
}

/**
 * Cookie attributes obeying production domain isolation:
 * sets `domain: ".walink.ma"` ONLY on walink.ma subdomains; omits domain on localhost.
 */
export function buildCustomerCookieOptions(hostHeader?: string | null): {
  name: string;
  httpOnly: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
  secure: boolean;
  domain?: string;
} {
  const cleanHost = (hostHeader || "").split(":")[0].trim().toLowerCase();
  const isWalinkDomain =
    cleanHost === "walink.ma" || cleanHost.endsWith(".walink.ma");

  const options: {
    name: string;
    httpOnly: boolean;
    sameSite: "lax";
    path: string;
    maxAge: number;
    secure: boolean;
    domain?: string;
  } = {
    name: CUSTOMER_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
    secure: process.env.NODE_ENV === "production",
  };

  if (isWalinkDomain) {
    options.domain = ".walink.ma";
  }

  return options;
}
