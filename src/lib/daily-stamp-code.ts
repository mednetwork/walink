import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import prisma from "@/lib/prisma";
import { invalidateMerchantCache } from "@/lib/cache";

export const MOROCCO_TIMEZONE = "Africa/Casablanca";
const COMPARE_HMAC_KEY = randomBytes(32);
export const VALID_STAMP_METHODS = ["MERCHANT_SCAN", "CUSTOMER_QR"] as const;
export type StampMethodType = (typeof VALID_STAMP_METHODS)[number];

export function normalizeStampMethod(raw?: string | null): StampMethodType {
  return raw === "CUSTOMER_QR" ? "CUSTOMER_QR" : "MERCHANT_SCAN";
}

export function normalizeSelfStampCooldownHours(raw?: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 12;
  if (num <= 4) return 4;
  if (num <= 6) return 6;
  if (num <= 12) return 12;
  return 24;
}

const NODE_DEV_DAILY_SECRET_SYM = Symbol.for("walink.node.dev.daily.secret");

function getDailyCodeMasterSecret(): string {
  const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (envSecret) {
    return envSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("ADMIN_SESSION_SECRET is required in production.");
  }
  const store = globalThis as Record<symbol, string | undefined>;
  if (!store[NODE_DEV_DAILY_SECRET_SYM]) {
    store[NODE_DEV_DAILY_SECRET_SYM] = randomBytes(32).toString("hex");
  }
  return store[NODE_DEV_DAILY_SECRET_SYM] as string;
}

/**
 * Generates an immutable cryptographically random hex secret/token.
 */
export function generateSelfStampSecret(byteLength = 8): string {
  return randomBytes(byteLength).toString("hex");
}

/**
 * Race-free helper to guarantee every store has an immutable daily salt for cashier recovery codes.
 * Returns immediately with 0 DB queries when existingSalt is already populated.
 */
export async function ensureMerchantDailySalt(
  merchantId: string,
  existingSalt?: string | null,
  slug?: string | null
): Promise<string> {
  if (typeof existingSalt === "string" && existingSalt.trim().length > 0) {
    return existingSalt.trim();
  }

  const generated = generateSelfStampSecret(8);
  await prisma.merchant.updateMany({
    where: {
      id: merchantId,
      OR: [{ selfStampDailySalt: null }, { selfStampDailySalt: "" }],
    },
    data: { selfStampDailySalt: generated },
  });

  const persisted = await prisma.merchant.findUnique({
    where: { id: merchantId },
    select: { selfStampDailySalt: true },
  });

  invalidateMerchantCache(slug);
  return persisted?.selfStampDailySalt?.trim() || generated;
}

/**
 * Constant-time UTF-8 string comparison that hashes both inputs with HMAC-SHA256
 * to a fixed 32-byte digest before calling Node's crypto.timingSafeEqual.
 */
export function timingSafeCompare(a: string, b: string): boolean {
  const hmacA = createHmac("sha256", COMPARE_HMAC_KEY)
    .update(String(a), "utf8")
    .digest();
  const hmacB = createHmac("sha256", COMPARE_HMAC_KEY)
    .update(String(b), "utf8")
    .digest();
  return timingSafeEqual(hmacA, hmacB);
}

/**
 * Returns the calendar date string ("YYYY-MM-DD") in Morocco timezone (Africa/Casablanca).
 */
export function getMoroccoDateKey(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: MOROCCO_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Formats a "YYYY-MM-DD" key into a human-friendly Arabic weekday + date label.
 */
export function formatMoroccoDateLabel(dateKey: string): string {
  const parts = dateKey.split("-").map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateKey;
  }
  const [y, m, d] = parts;
  const utcMidday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("ar-MA", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(utcMidday);
}

/**
 * Deterministically computes a 4-digit daily code ("0000"-"9999") for a merchant on a given Casablanca date.
 */
export function computeDailyStampCode(
  merchantId: string,
  salt: string,
  dateKey: string = getMoroccoDateKey()
): string {
  const hmac = createHmac("sha256", getDailyCodeMasterSecret());
  hmac.update(`${merchantId}:${salt}:${dateKey}`);
  const digest = hmac.digest();
  const num = digest.readUInt32BE(0) % 10000;
  return String(num).padStart(4, "0");
}

/**
 * Verifies a user-supplied 4-digit code against today's Morocco date in constant time.
 */
export function verifyDailyStampCode(
  inputCode: string,
  merchantId: string,
  salt: string,
  dateKey: string = getMoroccoDateKey()
): boolean {
  const cleanInput = String(inputCode || "").trim();
  if (!/^\d{4}$/.test(cleanInput)) {
    return false;
  }
  const expected = computeDailyStampCode(merchantId, salt, dateKey);
  return timingSafeCompare(cleanInput, expected);
}

export interface UpcomingDailyCodeItem {
  dateKey: string;
  label: string;
  code: string;
  isToday: boolean;
}

/**
 * Builds a 7-day rolling schedule of 4-digit daily codes starting today (Morocco TZ)
 * so merchant owners can share or print a weekly slip for cashiers without phones.
 */
export function getUpcomingDailyCodes(
  merchantId: string,
  salt: string,
  days = 7,
  now: Date = new Date()
): UpcomingDailyCodeItem[] {
  const todayKey = getMoroccoDateKey(now);
  const [y, m, d] = todayKey.split("-").map((p) => parseInt(p, 10));
  const result: UpcomingDailyCodeItem[] = [];

  for (let offset = 0; offset < days; offset += 1) {
    const dt = new Date(Date.UTC(y, m - 1, d + offset, 12, 0, 0));
    const dateKey = dt.toISOString().slice(0, 10);
    result.push({
      dateKey,
      label: formatMoroccoDateLabel(dateKey),
      code: computeDailyStampCode(merchantId, salt, dateKey),
      isToday: offset === 0,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Sliding-Window Self-Stamp Brute-Force Rate Limiter (Max 5 failures / 15 min)
// ---------------------------------------------------------------------------
interface SelfStampRateEntry {
  attempts: number;
  lockUntil: number;
  firstAttempt: number;
}

const SELF_STAMP_WINDOW_MS = 15 * 60 * 1000;
const SELF_STAMP_MAX_ATTEMPTS = 5;
const MAX_RATE_MAP_ENTRIES = 5_000;

function setBoundedMapEntry<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  maxSize: number = MAX_RATE_MAP_ENTRIES
): void {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, value);
}

declare global {
  // eslint-disable-next-line no-var
  var __walinkSelfStampRateMap: Map<string, SelfStampRateEntry> | undefined;
}

const selfStampRateMap =
  globalThis.__walinkSelfStampRateMap ?? new Map<string, SelfStampRateEntry>();

if (!globalThis.__walinkSelfStampRateMap) {
  globalThis.__walinkSelfStampRateMap = selfStampRateMap;
}

export function checkSelfStampRateLimit(keys: string[]): {
  allowed: boolean;
  retryAfterMinutes: number;
} {
  const now = Date.now();
  for (const key of keys) {
    const entry = selfStampRateMap.get(key);
    if (!entry) continue;
    if (entry.lockUntil > now) {
      return {
        allowed: false,
        retryAfterMinutes: Math.max(1, Math.ceil((entry.lockUntil - now) / 60000)),
      };
    }
    if (now - entry.firstAttempt > SELF_STAMP_WINDOW_MS) {
      selfStampRateMap.delete(key);
    }
  }
  return { allowed: true, retryAfterMinutes: 0 };
}

export function recordSelfStampFailure(keys: string[]): {
  locked: boolean;
  remainingAttempts: number;
} {
  const now = Date.now();
  let minRemaining = SELF_STAMP_MAX_ATTEMPTS;
  let isLocked = false;

  for (const key of keys) {
    let entry = selfStampRateMap.get(key);
    if (!entry || now - entry.firstAttempt > SELF_STAMP_WINDOW_MS) {
      entry = { attempts: 1, lockUntil: 0, firstAttempt: now };
    } else {
      entry.attempts += 1;
    }

    if (entry.attempts >= SELF_STAMP_MAX_ATTEMPTS) {
      entry.lockUntil = now + SELF_STAMP_WINDOW_MS;
      isLocked = true;
      minRemaining = 0;
    } else {
      minRemaining = Math.min(
        minRemaining,
        Math.max(0, SELF_STAMP_MAX_ATTEMPTS - entry.attempts)
      );
    }

    setBoundedMapEntry(selfStampRateMap, key, entry);
  }

  return { locked: isLocked, remainingAttempts: minRemaining };
}

export function resetSelfStampRateLimit(keys: string[]): void {
  for (const key of keys) {
    selfStampRateMap.delete(key);
  }
}

/**
 * Computes a daily HMAC proof token scoped to a merchant's /join/[slug] SSR page
 * so unified single-QR submissions verify origin without exposing selfStampDailySalt or selfStampToken.
 */
export function createJoinStampProof(
  merchantId: string,
  salt: string,
  dateKey: string = getMoroccoDateKey()
): string {
  const hmac = createHmac("sha256", getDailyCodeMasterSecret());
  hmac.update(`join-proof:${merchantId}:${salt}:${dateKey}`);
  return hmac.digest("hex").slice(0, 24);
}

/**
 * Verifies a /join/[slug] proof token against today's or yesterday's Morocco date
 * so customers who load the page around midnight aren't rejected on submission.
 */
export function verifyJoinStampProof(
  proof: string,
  merchantId: string,
  salt: string,
  now: Date = new Date()
): boolean {
  const cleanProof = String(proof || "").trim();
  if (!/^[a-f0-9]{24}$/i.test(cleanProof)) {
    return false;
  }
  const todayKey = getMoroccoDateKey(now);
  if (timingSafeCompare(cleanProof, createJoinStampProof(merchantId, salt, todayKey))) {
    return true;
  }
  const yesterdayKey = getMoroccoDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return timingSafeCompare(cleanProof, createJoinStampProof(merchantId, salt, yesterdayKey));
}

// ---------------------------------------------------------------------------
// Sliding-Window Phone Lookup Rate Limiter (Prevents Phone Enumeration)
// ---------------------------------------------------------------------------
const LOOKUP_WINDOW_MS = 15 * 60 * 1000;
const LOOKUP_MAX_REQUESTS = 20;

interface LookupRateEntry {
  count: number;
  windowStart: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __walinkJoinLookupRateMap: Map<string, LookupRateEntry> | undefined;
}

const joinLookupRateMap =
  globalThis.__walinkJoinLookupRateMap ?? new Map<string, LookupRateEntry>();

if (!globalThis.__walinkJoinLookupRateMap) {
  globalThis.__walinkJoinLookupRateMap = joinLookupRateMap;
}

export function checkJoinLookupRateLimit(
  ip: string,
  slug: string
): { allowed: boolean; retryAfterMinutes: number } {
  const key = `lookup:${ip}:${slug.trim().toLowerCase()}`;
  const now = Date.now();
  const entry = joinLookupRateMap.get(key);

  if (!entry || now - entry.windowStart > LOOKUP_WINDOW_MS) {
    setBoundedMapEntry(joinLookupRateMap, key, { count: 1, windowStart: now });
    return { allowed: true, retryAfterMinutes: 0 };
  }

  if (entry.count >= LOOKUP_MAX_REQUESTS) {
    const remainingMs = LOOKUP_WINDOW_MS - (now - entry.windowStart);
    return {
      allowed: false,
      retryAfterMinutes: Math.max(1, Math.ceil(remainingMs / 60000)),
    };
  }

  entry.count += 1;
  setBoundedMapEntry(joinLookupRateMap, key, entry);
  return { allowed: true, retryAfterMinutes: 0 };
}
