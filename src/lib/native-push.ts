import crypto from "crypto";
import http2 from "node:http2";
import prisma from "@/lib/prisma";
import { signGoogleJwt } from "@/lib/google-wallet";
import {
  ensureRuntimeEnvLoaded,
  getRuntimeEnvDiagnostics,
} from "@/lib/runtime-env";
import { runWithBoundedConcurrency } from "@/lib/utils";

const APNS_PROD_HOST = "https://api.push.apple.com:443";
const APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com:443";
const APNS_JWT_TTL_MS = 45 * 60 * 1000; // 45 minutes (prevents Apple 429 TooManyProviderTokenUpdates)
const FCM_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before expiry
const PUSH_NETWORK_TIMEOUT_MS = 8000;

export type NativePushPlatform = "ios" | "android";

export interface NativePushDeviceRecord {
  id: string;
  phone: string;
  platform: string;
  tokenHash: string;
  token: string;
  locale: string;
}

export interface NativePushMessagePayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  badge?: number;
}

interface ApnsJwtCacheEntry {
  cacheKey: string;
  jwt: string;
  expiresAt: number;
}

interface FcmAccessTokenCacheEntry {
  cacheKey: string;
  accessToken: string;
  expiresAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __walinkApnsJwtCache: ApnsJwtCacheEntry | undefined;
  // eslint-disable-next-line no-var
  var __walinkFcmTokenCache: FcmAccessTokenCacheEntry | undefined;
}

function reconstructPemBody(body: string, label: string): string {
  const cleanBody = body.replace(/[^A-Za-z0-9+/=]/g, "");
  if (!cleanBody) return "";
  const wrapped = cleanBody.match(/.{1,64}/g)?.join("\n") || cleanBody;
  return `-----BEGIN ${label}-----\n${wrapped}\n-----END ${label}-----`;
}

function normalizePemFromEnv(raw?: string | null): string {
  if (!raw) return "";
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1);
  }
  val = val.replace(/\\n/g, "\n").trim();

  // Support base64-encoded .p8/.pem env values as well as bare PKCS#8 DER bodies
  if (!val.includes("PRIVATE KEY") && /^[A-Za-z0-9+/=\s]+$/.test(val)) {
    const compact = val.replace(/\s+/g, "");
    try {
      const decoded = Buffer.from(compact, "base64").toString("utf8");
      if (decoded.includes("PRIVATE KEY")) {
        val = decoded.trim();
      } else if (/^(MIGT|MIGH)/i.test(compact)) {
        return reconstructPemBody(compact, "PRIVATE KEY");
      }
    } catch {
      // Ignore base64 decode errors
    }
  }

  // Reconstruct PEM if newlines were collapsed into spaces by HTML env inputs
  const pemMatch = val.match(
    /-----BEGIN ([A-Z0-9 ]+PRIVATE KEY)-----([\s\S]*?)-----END \1-----/
  );
  if (pemMatch) {
    return reconstructPemBody(pemMatch[2], pemMatch[1]);
  }

  return val;
}

export function hashPushToken(token: string): string {
  return crypto.createHash("sha256").update(token.trim()).digest("hex");
}

export function toRelativeAppPath(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== "string") {
    return "/wallet";
  }
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const relative = `${parsed.pathname || "/wallet"}${parsed.search || ""}`;
    if (relative.startsWith("/") && !relative.startsWith("//")) {
      return relative;
    }
  } catch {
    // Fall back to /wallet
  }
  return "/wallet";
}

interface ApnsConfig {
  isConfigured: boolean;
  keyId: string;
  teamId: string;
  privateKey: string;
  bundleId: string;
  allowSandboxFallback: boolean;
}

function getApnsConfig(): ApnsConfig {
  ensureRuntimeEnvLoaded();
  const keyId = (process.env.APPLE_APNS_KEY_ID || "").trim();
  const teamId = (
    process.env.APPLE_APNS_TEAM_ID ||
    process.env.APPLE_TEAM_ID ||
    ""
  ).trim();
  const privateKey = normalizePemFromEnv(process.env.APPLE_APNS_AUTH_KEY_P8);
  const bundleId = (
    process.env.APPLE_APNS_BUNDLE_ID || "ma.walink.wallet"
  ).trim();
  const allowSandboxFallback =
    (process.env.APPLE_APNS_ALLOW_SANDBOX_FALLBACK || "").trim().toLowerCase() ===
    "true";

  const isConfigured = Boolean(
    keyId &&
      teamId &&
      privateKey &&
      privateKey.includes("PRIVATE KEY") &&
      bundleId
  );

  return {
    isConfigured,
    keyId,
    teamId,
    privateKey,
    bundleId,
    allowSandboxFallback,
  };
}

interface FcmConfig {
  isConfigured: boolean;
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getFcmConfig(): FcmConfig {
  ensureRuntimeEnvLoaded();
  let projectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  let clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  let privateKey = normalizePemFromEnv(process.env.FIREBASE_PRIVATE_KEY);

  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith("{")
        ? rawJson
        : Buffer.from(rawJson, "base64").toString("utf8");
      const parsed: unknown = JSON.parse(jsonText);
      if (isJsonObject(parsed)) {
        const pid = Reflect.get(parsed, "project_id");
        const email = Reflect.get(parsed, "client_email");
        const pkey = Reflect.get(parsed, "private_key");
        if (!projectId && typeof pid === "string") {
          projectId = pid.trim();
        }
        if (!clientEmail && typeof email === "string") {
          clientEmail = email.trim();
        }
        if (!privateKey && typeof pkey === "string") {
          privateKey = normalizePemFromEnv(pkey);
        }
      }
    } catch {
      // Ignore malformed service account JSON; isConfigured remains false
    }
  }

  const isConfigured = Boolean(
    projectId &&
      clientEmail &&
      privateKey &&
      privateKey.includes("PRIVATE KEY")
  );

  return {
    isConfigured,
    projectId,
    clientEmail,
    privateKey,
  };
}

export function getNativePushProviderStatus(): {
  iosApnsConfigured: boolean;
  androidFcmConfigured: boolean;
  sandboxFallback: boolean;
} {
  const apns = getApnsConfig();
  const fcm = getFcmConfig();
  return {
    iosApnsConfigured: apns.isConfigured,
    androidFcmConfigured: fcm.isConfigured,
    sandboxFallback: apns.allowSandboxFallback,
  };
}

function getCachedApnsProviderJwt(config: ApnsConfig): string {
  const now = Date.now();
  const cacheKey = `${config.keyId}:${config.teamId}`;
  const cached = globalThis.__walinkApnsJwtCache;
  if (cached && cached.cacheKey === cacheKey && cached.expiresAt > now) {
    return cached.jwt;
  }

  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", kid: config.keyId })
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ iss: config.teamId, iat: Math.floor(now / 1000) })
  ).toString("base64url");
  const unsignedJwt = `${header}.${payload}`;

  // Apple APNs strictly requires IEEE P1363 raw (r||s) signature encoding for ES256 JWTs
  const signature = crypto
    .sign("sha256", Buffer.from(unsignedJwt), {
      key: config.privateKey,
      dsaEncoding: "ieee-p1363",
    })
    .toString("base64url");

  const jwt = `${unsignedJwt}.${signature}`;
  globalThis.__walinkApnsJwtCache = {
    cacheKey,
    jwt,
    expiresAt: now + APNS_JWT_TTL_MS,
  };
  return jwt;
}

async function getFcmAccessToken(config: FcmConfig): Promise<string | null> {
  const now = Date.now();
  const cacheKey = `${config.projectId}:${config.clientEmail}`;
  const cached = globalThis.__walinkFcmTokenCache;
  if (cached && cached.cacheKey === cacheKey && cached.expiresAt > now) {
    return cached.accessToken;
  }

  const iatSec = Math.floor(now / 1000);
  const assertion = signGoogleJwt(
    {
      iss: config.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: iatSec,
      exp: iatSec + 3600,
    },
    config.clientEmail,
    config.privateKey
  );

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(PUSH_NETWORK_TIMEOUT_MS),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
    if (!res.ok) {
      return null;
    }
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) {
      return null;
    }
    const ttlMs = Math.max(
      60_000,
      Number(json.expires_in || 3600) * 1000 - FCM_TOKEN_REFRESH_BUFFER_MS
    );
    globalThis.__walinkFcmTokenCache = {
      cacheKey,
      accessToken: json.access_token,
      expiresAt: now + ttlMs,
    };
    return json.access_token;
  } catch (err) {
    console.warn("[NativePush FCM] OAuth token fetch failed:", err);
    return null;
  }
}

interface ApnsSingleResult {
  delivered: boolean;
  isDeadToken: boolean;
  retryableInSandbox: boolean;
}

function sendSingleApnsRequest(
  client: http2.ClientHttp2Session,
  deviceToken: string,
  jwt: string,
  bundleId: string,
  bodyJson: string
): Promise<ApnsSingleResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: ApnsSingleResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ delivered: false, isDeadToken: false, retryableInSandbox: false });
    }, PUSH_NETWORK_TIMEOUT_MS);

    try {
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${deviceToken}`,
        authorization: `bearer ${jwt}`,
        "apns-topic": bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      });

      let statusCode = 0;
      let responseBody = "";

      req.on("response", (headers) => {
        statusCode = Number(headers[":status"] || 0);
      });

      req.on("data", (chunk) => {
        responseBody += String(chunk);
      });

      req.on("end", () => {
        if (statusCode === 200) {
          finish({ delivered: true, isDeadToken: false, retryableInSandbox: false });
          return;
        }
        let reason = "";
        try {
          const parsed: unknown = JSON.parse(responseBody);
          if (isJsonObject(parsed)) {
            const rawReason = Reflect.get(parsed, "reason");
            reason = typeof rawReason === "string" ? rawReason : "";
          }
        } catch {
          reason = "";
        }

        console.warn(
          `[NativePush APNs] Delivery rejected: status=${statusCode} reason=${reason || "unknown"}`
        );

        const isUnregistered =
          statusCode === 410 ||
          reason === "Unregistered" ||
          reason === "BadDeviceToken" ||
          reason === "DeviceTokenNotForTopic";

        finish({
          delivered: false,
          isDeadToken: isUnregistered,
          retryableInSandbox:
            reason === "BadDeviceToken" || reason === "Unregistered" || statusCode === 400 || statusCode === 410,
        });
      });

      req.on("error", () => {
        finish({ delivered: false, isDeadToken: false, retryableInSandbox: false });
      });

      req.write(bodyJson);
      req.end();
    } catch {
      finish({ delivered: false, isDeadToken: false, retryableInSandbox: false });
    }
  });
}

interface PreparedApnsJob {
  device: NativePushDeviceRecord;
  bodyJson: string;
}

async function sendApnsBatchToHost(
  host: string,
  jobs: PreparedApnsJob[],
  config: ApnsConfig,
  jwt: string
): Promise<{
  sentCount: number;
  sandboxCandidates: PreparedApnsJob[];
  deadTokenHashes: string[];
}> {
  if (jobs.length === 0) {
    return { sentCount: 0, sandboxCandidates: [], deadTokenHashes: [] };
  }

  let client: http2.ClientHttp2Session | null = null;
  let sentCount = 0;
  const sandboxCandidates: PreparedApnsJob[] = [];
  const deadTokenHashes: string[] = [];

  try {
    client = http2.connect(host);
    client.on("error", (err) => {
      console.warn(`[NativePush APNs] HTTP/2 session error (${host}):`, err.message);
    });

    const activeClient = client;
    await runWithBoundedConcurrency(jobs, 10, async (item) => {
      if (activeClient.closed || activeClient.destroyed) {
        return;
      }

      const result = await sendSingleApnsRequest(
        activeClient,
        item.device.token,
        jwt,
        config.bundleId,
        item.bodyJson
      );

      if (result.delivered) {
        sentCount += 1;
      } else if (
        host === APNS_PROD_HOST &&
        config.allowSandboxFallback &&
        result.retryableInSandbox
      ) {
        // Hold off marking dead until sandbox also rejects it
        sandboxCandidates.push(item);
      } else if (result.isDeadToken) {
        deadTokenHashes.push(item.device.tokenHash);
      }
    });
  } catch (err) {
    console.warn(`[NativePush APNs] Batch send failed (${host}):`, err);
  } finally {
    if (client) {
      try {
        if (!client.closed) {
          client.close();
        }
      } catch {
        try {
          client.destroy();
        } catch {
          // Ignore close cleanup errors
        }
      }
    }
  }

  return { sentCount, sandboxCandidates, deadTokenHashes };
}

async function executePreparedApnsBatch(
  jobs: PreparedApnsJob[],
  config: ApnsConfig
): Promise<{ sent: number; deadTokenHashes: string[] }> {
  if (jobs.length === 0) {
    return { sent: 0, deadTokenHashes: [] };
  }

  let jwt = "";
  try {
    jwt = getCachedApnsProviderJwt(config);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[NativePush APNs] JWT signing failed: ${msg}`);
    return { sent: 0, deadTokenHashes: [] };
  }

  const prodRes = await sendApnsBatchToHost(APNS_PROD_HOST, jobs, config, jwt);
  let totalSent = prodRes.sentCount;
  const deadHashes = [...prodRes.deadTokenHashes];

  if (config.allowSandboxFallback && prodRes.sandboxCandidates.length > 0) {
    const sandboxRes = await sendApnsBatchToHost(
      APNS_SANDBOX_HOST,
      prodRes.sandboxCandidates,
      config,
      jwt
    );
    totalSent += sandboxRes.sentCount;
    // Only delete if BOTH production and sandbox rejected the token as dead
    deadHashes.push(...sandboxRes.deadTokenHashes);
  }

  return { sent: totalSent, deadTokenHashes: deadHashes };
}

async function sendApnsNotifications(
  items: Array<{ device: NativePushDeviceRecord; payload: NativePushMessagePayload }>
): Promise<{ sent: number; deadTokenHashes: string[] }> {
  if (items.length === 0) {
    return { sent: 0, deadTokenHashes: [] };
  }

  const config = getApnsConfig();
  if (!config.isConfigured) {
    const apnsEnvKeys = Object.keys(process.env)
      .filter((k) => k.includes("APNS"))
      .sort()
      .join(",");
    const keyIdLen = (process.env.APPLE_APNS_KEY_ID || "").trim().length;
    const p8Len = (process.env.APPLE_APNS_AUTH_KEY_P8 || "").trim().length;
    const hasApnsTeam = Boolean((process.env.APPLE_APNS_TEAM_ID || "").trim());
    const hasApnsBundle = Boolean((process.env.APPLE_APNS_BUNDLE_ID || "").trim());
    const hasCron = Boolean((process.env.CRON_SECRET || "").trim());
    const envDiag = getRuntimeEnvDiagnostics();
    console.warn(
      `[NativePush APNs] Skipping send (${items.length} device(s)): missing/invalid APNs env (hasKeyId=${Boolean(config.keyId)} keyIdLen=${keyIdLen} hasTeamId=${Boolean(config.teamId)} hasApnsTeam=${hasApnsTeam} hasApnsBundle=${hasApnsBundle} hasPemHeader=${config.privateKey.includes("PRIVATE KEY")} p8Len=${p8Len} hasCron=${hasCron} apnsEnvKeys=[${apnsEnvKeys}] cwd=${envDiag.cwd} argv1=${envDiag.argv1} homeSet=${envDiag.homeSet} foundEnv=[${envDiag.foundFiles.join(",")}] bundleId=${config.bundleId})`
    );
    return { sent: 0, deadTokenHashes: [] };
  }

  const preparedJobs: PreparedApnsJob[] = items.map((item) => {
    const relativeUrl = toRelativeAppPath(item.payload.url);
    const resolvedBadge =
      typeof item.payload.badge === "number" && Number.isFinite(item.payload.badge)
        ? Math.max(0, Math.floor(item.payload.badge))
        : 1;
    const bodyJson = JSON.stringify({
      aps: {
        alert: {
          title: item.payload.title,
          body: item.payload.body,
        },
        sound: "default",
        badge: resolvedBadge,
        ...(item.payload.tag ? { "thread-id": item.payload.tag } : {}),
      },
      url: relativeUrl,
    });
    return { device: item.device, bodyJson };
  });

  const result = await executePreparedApnsBatch(preparedJobs, config);

  console.log(
    `[NativePush APNs] Batch completed: delivered=${result.sent}/${items.length} dead=${result.deadTokenHashes.length}`
  );
  return result;
}

/**
 * Synchronizes the iOS Home Screen icon badge count silently without a visible alert or sound.
 * Uses Apple-required apns-push-type "alert" with a badge-only aps payload.
 */
export async function sendApnsBadgeSync(
  phone: string,
  badgeCount: number
): Promise<void> {
  const safePhone = phone.trim();
  if (!safePhone) return;

  const config = getApnsConfig();
  if (!config.isConfigured) {
    return;
  }

  const devices = await prisma.nativePushDevice.findMany({
    where: { phone: safePhone, platform: "ios" },
    select: {
      id: true,
      phone: true,
      platform: true,
      tokenHash: true,
      token: true,
      locale: true,
    },
  });

  if (devices.length === 0) {
    return;
  }

  const safeBadge = Number.isFinite(badgeCount)
    ? Math.max(0, Math.floor(badgeCount))
    : 0;
  const bodyJson = JSON.stringify({
    aps: {
      badge: safeBadge,
    },
  });

  const result = await executePreparedApnsBatch(
    devices.map((device) => ({ device, bodyJson })),
    config
  );

  if (result.deadTokenHashes.length > 0) {
    await purgeDeadNativeTokens(result.deadTokenHashes);
  }
}

async function sendFcmNotifications(
  items: Array<{ device: NativePushDeviceRecord; payload: NativePushMessagePayload }>
): Promise<{ sent: number; deadTokenHashes: string[] }> {
  const config = getFcmConfig();
  if (!config.isConfigured || items.length === 0) {
    return { sent: 0, deadTokenHashes: [] };
  }

  const accessToken = await getFcmAccessToken(config);
  if (!accessToken) {
    return { sent: 0, deadTokenHashes: [] };
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;
  let sent = 0;
  const deadTokenHashes: string[] = [];

  await runWithBoundedConcurrency(items, 8, async ({ device, payload }) => {
    const relativeUrl = toRelativeAppPath(payload.url);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(PUSH_NETWORK_TIMEOUT_MS),
        body: JSON.stringify({
          message: {
            token: device.token,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: {
              url: relativeUrl,
              ...(payload.tag ? { tag: payload.tag } : {}),
            },
            android: {
              priority: "HIGH",
              notification: {
                channel_id: "walink_loyalty",
                icon: "ic_stat_walink",
                color: "#F85B04",
                sound: "default",
                ...(payload.tag ? { tag: payload.tag } : {}),
              },
            },
          },
        }),
      });

      if (res.ok) {
        sent += 1;
        return;
      }

      if (res.status === 404) {
        console.warn(
          "[NativePush FCM] Delivery rejected: status=404 reason=UNREGISTERED"
        );
        deadTokenHashes.push(device.tokenHash);
        return;
      }

      try {
        const errJson = (await res.json()) as {
          error?: {
            status?: string;
            details?: Array<{ errorCode?: string }>;
          };
        };
        const fcmErrorCode = errJson.error?.details?.find((d) => d.errorCode)?.errorCode;
        console.warn(
          `[NativePush FCM] Delivery rejected: status=${res.status} reason=${fcmErrorCode || errJson.error?.status || "unknown"}`
        );
        if (
          fcmErrorCode === "UNREGISTERED" ||
          errJson.error?.status === "NOT_FOUND"
        ) {
          deadTokenHashes.push(device.tokenHash);
        }
      } catch {
        console.warn(
          `[NativePush FCM] Delivery rejected: status=${res.status} reason=unparseable_response`
        );
      }
    } catch (err) {
      console.warn("[NativePush FCM] Send request error:", err);
    }
  });

  return { sent, deadTokenHashes };
}

async function purgeDeadNativeTokens(tokenHashes: string[]): Promise<void> {
  if (tokenHashes.length === 0) return;
  const unique = Array.from(new Set(tokenHashes));
  try {
    await prisma.nativePushDevice.deleteMany({
      where: { tokenHash: { in: unique } },
    });
  } catch (err) {
    console.warn("[NativePush] Failed deleting dead tokens:", err);
  }
}

export async function dispatchNativePushToDevices(
  jobs: Array<{ device: NativePushDeviceRecord; payload: NativePushMessagePayload }>
): Promise<{ iosSent: number; androidSent: number; pruned: number }> {
  if (jobs.length === 0) {
    return { iosSent: 0, androidSent: 0, pruned: 0 };
  }

  const iosItems = jobs.filter((j) => j.device.platform === "ios");
  const androidItems = jobs.filter((j) => j.device.platform === "android");

  const [apnsResult, fcmResult] = await Promise.all([
    sendApnsNotifications(iosItems),
    sendFcmNotifications(androidItems),
  ]);

  const deadHashes = [...apnsResult.deadTokenHashes, ...fcmResult.deadTokenHashes];
  if (deadHashes.length > 0) {
    await purgeDeadNativeTokens(deadHashes);
  }

  return {
    iosSent: apnsResult.sent,
    androidSent: fcmResult.sent,
    pruned: deadHashes.length,
  };
}

export async function dispatchNativePushBatch(
  entries: Array<{ phone: string; payload: NativePushMessagePayload }>
): Promise<{ iosSent: number; androidSent: number; pruned: number }> {
  if (entries.length === 0) {
    return { iosSent: 0, androidSent: 0, pruned: 0 };
  }

  const phones = Array.from(
    new Set(entries.map((e) => e.phone.trim()).filter(Boolean))
  );
  if (phones.length === 0) {
    return { iosSent: 0, androidSent: 0, pruned: 0 };
  }

  const [devices, customerUnreadRows] = await Promise.all([
    prisma.nativePushDevice.findMany({
      where: { phone: { in: phones } },
      select: {
        id: true,
        phone: true,
        platform: true,
        tokenHash: true,
        token: true,
        locale: true,
      },
    }),
    prisma.customer.findMany({
      where: { phone: { in: phones } },
      select: {
        phone: true,
        _count: {
          select: {
            notifications: {
              where: { isRead: false },
            },
          },
        },
      },
    }),
  ]);

  if (devices.length === 0) {
    return { iosSent: 0, androidSent: 0, pruned: 0 };
  }

  const unreadByPhone = new Map<string, number>();
  for (const row of customerUnreadRows) {
    const existingCount = unreadByPhone.get(row.phone) || 0;
    unreadByPhone.set(row.phone, existingCount + row._count.notifications);
  }

  const devicesByPhone = new Map<string, NativePushDeviceRecord[]>();
  for (const device of devices) {
    const list = devicesByPhone.get(device.phone) || [];
    list.push(device);
    devicesByPhone.set(device.phone, list);
  }

  const jobs: Array<{
    device: NativePushDeviceRecord;
    payload: NativePushMessagePayload;
  }> = [];
  const seenDevicePayload = new Set<string>();

  for (const entry of entries) {
    const normalizedPhone = entry.phone.trim();
    const matchedDevices = devicesByPhone.get(normalizedPhone) || [];
    const resolvedBadge =
      typeof entry.payload.badge === "number" && Number.isFinite(entry.payload.badge)
        ? Math.max(0, Math.floor(entry.payload.badge))
        : Math.max(1, unreadByPhone.get(normalizedPhone) || 1);

    for (const device of matchedDevices) {
      const dedupeKey = `${device.tokenHash}:${entry.payload.tag || entry.payload.title}`;
      if (seenDevicePayload.has(dedupeKey)) continue;
      seenDevicePayload.add(dedupeKey);
      jobs.push({
        device,
        payload: {
          ...entry.payload,
          badge: resolvedBadge,
        },
      });
    }
  }

  return dispatchNativePushToDevices(jobs);
}
