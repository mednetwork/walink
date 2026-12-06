import dns from "node:dns/promises";
import net from "node:net";
import * as webpush from "web-push";
import prisma from "@/lib/prisma";

export interface ValidWebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const TRUSTED_PUSH_DOMAINS = [
  "googleapis.com",
  "push.apple.com",
  "services.mozilla.com",
  "notify.windows.com",
  "push.samsungosp.com",
  "push.opera.com",
  "push.huawei.com",
] as const;

declare global {
  // eslint-disable-next-line no-var
  var __walinkVapidKeysPromise: Promise<VapidKeyPair> | undefined;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().split("%")[0];
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    return isPrivateIpv4(ip);
  }
  if (ipVersion === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
    // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (net.isIPv4(mapped)) {
        return isPrivateIpv4(mapped);
      }
      const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const hi = Number.parseInt(hexMatch[1], 16);
        const lo = Number.parseInt(hexMatch[2], 16);
        const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIpv4(dotted);
      }
      return true;
    }
    return false;
  }
  return true;
}

async function resolvesOnlyToPublicIps(hostname: string): Promise<boolean> {
  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return false;
    }
    return records.every((rec) => !isPrivateOrReservedIp(rec.address));
  } catch {
    return false;
  }
}

function isTrustedPushHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".local")) {
    return false;
  }
  if (net.isIP(host) !== 0) {
    return false;
  }
  return TRUSTED_PUSH_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

/**
 * Validates and parses a browser PushSubscription JSON or object with strict SSRF endpoint checks.
 */
export function parseAndValidatePushSubscription(
  raw: unknown
): ValidWebPushSubscription | null {
  if (!raw) return null;

  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!obj || typeof obj !== "object") return null;
  const candidate = obj as Record<string, unknown>;

  if (
    typeof candidate.endpoint !== "string" ||
    candidate.endpoint.length < 12 ||
    candidate.endpoint.length > 2048
  ) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidate.endpoint);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:") return null;
  if (parsedUrl.username || parsedUrl.password) return null;
  if (!isTrustedPushHost(parsedUrl.hostname)) return null;

  const keys = candidate.keys;
  if (!keys || typeof keys !== "object") return null;
  const keysRec = keys as Record<string, unknown>;

  if (
    typeof keysRec.p256dh !== "string" ||
    keysRec.p256dh.length < 40 ||
    typeof keysRec.auth !== "string" ||
    keysRec.auth.length < 16
  ) {
    return null;
  }

  return {
    endpoint: parsedUrl.toString(),
    expirationTime:
      typeof candidate.expirationTime === "number"
        ? candidate.expirationTime
        : null,
    keys: {
      p256dh: keysRec.p256dh,
      auth: keysRec.auth,
    },
  };
}

async function resolveOrCreateVapidKeys(): Promise<VapidKeyPair> {
  const subject =
    process.env.VAPID_SUBJECT?.trim() || "mailto:support@walink.ma";
  const envPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim();

  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }

  const existing = await prisma.systemSetting.findMany({
    where: {
      key: { in: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"] },
    },
  });

  const existingMap = new Map(existing.map((row) => [row.key, row.value]));
  const storedPublic = existingMap.get("VAPID_PUBLIC_KEY");
  const storedPrivate = existingMap.get("VAPID_PRIVATE_KEY");

  if (storedPublic && storedPrivate) {
    return { publicKey: storedPublic, privateKey: storedPrivate, subject };
  }

  // Generate fresh VAPID keypair and insert race-safely (skipDuplicates avoids P2002 race)
  const generated = webpush.generateVAPIDKeys();
  await prisma.systemSetting.createMany({
    data: [
      { key: "VAPID_PUBLIC_KEY", value: generated.publicKey },
      { key: "VAPID_PRIVATE_KEY", value: generated.privateKey },
    ],
    skipDuplicates: true,
  });

  // Re-read authoritative pair in case a concurrent worker inserted first
  const authoritative = await prisma.systemSetting.findMany({
    where: {
      key: { in: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"] },
    },
  });
  const authMap = new Map(authoritative.map((row) => [row.key, row.value]));
  return {
    publicKey: authMap.get("VAPID_PUBLIC_KEY") || generated.publicKey,
    privateKey: authMap.get("VAPID_PRIVATE_KEY") || generated.privateKey,
    subject,
  };
}

async function getVapidKeyPair(): Promise<VapidKeyPair> {
  if (!globalThis.__walinkVapidKeysPromise) {
    globalThis.__walinkVapidKeysPromise = resolveOrCreateVapidKeys().catch(
      (err) => {
        globalThis.__walinkVapidKeysPromise = undefined;
        throw err;
      }
    );
  }
  return globalThis.__walinkVapidKeysPromise;
}

/**
 * Returns ONLY the non-secret VAPID Public Key for browser PushManager.subscribe().
 */
export async function getPublicVapidKey(): Promise<string> {
  const keys = await getVapidKeyPair();
  return keys.publicKey;
}

export interface WebPushDispatchInput {
  customerId: string;
  pushSubscription: string | null | undefined;
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/**
 * Sends a cryptographic RFC 8291 Web Push background notification via web-push.
 * Automatically clears stale 404/410 subscriptions from the database.
 */
export async function sendWebPushToCustomer(
  input: WebPushDispatchInput
): Promise<boolean> {
  const subscription = parseAndValidatePushSubscription(input.pushSubscription);
  if (!subscription) {
    return false;
  }

  try {
    const endpointHost = new URL(subscription.endpoint).hostname;
    if (!(await resolvesOnlyToPublicIps(endpointHost))) {
      console.warn(`[WebPush SSRF] Blocked push target resolving to non-public IP: ${endpointHost}`);
      return false;
    }
    const keys = await getVapidKeyPair();
    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);

    const payload = JSON.stringify({
      title: input.title,
      body: input.body,
      icon: "/icon-192.png?v=2",
      badge: "/badge-96.png?v=2",
      url: input.url,
      tag: input.tag || `walink-${Date.now()}`,
      renotify: true,
    });

    await webpush.sendNotification(subscription, payload, {
      TTL: 86400,
      urgency: "high",
    });

    return true;
  } catch (error: unknown) {
    const statusCode =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : null;

    const responseBody =
      error &&
      typeof error === "object" &&
      "body" in error &&
      typeof (error as { body?: unknown }).body === "string"
        ? (error as { body: string }).body
        : "";

    if (
      statusCode === 401 ||
      statusCode === 403 ||
      statusCode === 404 ||
      statusCode === 410
    ) {
      console.warn(
        `[WebPush] Clearing rejected subscription (status=${statusCode}) for customer=${input.customerId}:`,
        responseBody || "Endpoint/VAPID rejected"
      );
      const deadSubscriptionRaw =
        typeof input.pushSubscription === "string"
          ? input.pushSubscription
          : null;

      if (deadSubscriptionRaw) {
        const owner = await prisma.customer
          .findUnique({
            where: { id: input.customerId },
            select: { phone: true },
          })
          .catch(() => null);

        if (owner?.phone) {
          await prisma.customer
            .updateMany({
              where: {
                phone: owner.phone,
                pushSubscription: deadSubscriptionRaw,
              },
              data: { pushSubscription: null },
            })
            .catch(() => {});
        } else {
          await prisma.customer
            .updateMany({
              where: {
                id: input.customerId,
                pushSubscription: deadSubscriptionRaw,
              },
              data: { pushSubscription: null },
            })
            .catch(() => {});
        }
      }
    } else {
      console.warn(
        `[WebPush] Notification delivery warning (status=${statusCode ?? "unknown"}):`,
        responseBody || error
      );
    }

    return false;
  }
}

export interface DirectWebPushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export interface DirectWebPushResult {
  sent: boolean;
  expired: boolean;
}

/**
 * Sends a cryptographic Web Push notification directly to a validated subscription
 * (used for Merchant Owner PWA invoice notifications) with full SSRF/DNS protection.
 */
export async function sendWebPushToSubscription(
  rawSubscription: unknown,
  input: DirectWebPushPayload
): Promise<DirectWebPushResult> {
  const subscription = parseAndValidatePushSubscription(rawSubscription);
  if (!subscription) {
    return { sent: false, expired: true };
  }

  try {
    const endpointHost = new URL(subscription.endpoint).hostname;
    if (!(await resolvesOnlyToPublicIps(endpointHost))) {
      console.warn(
        `[WebPush SSRF] Blocked merchant push target resolving to non-public IP: ${endpointHost}`
      );
      return { sent: false, expired: false };
    }

    const keys = await getVapidKeyPair();
    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);

    const payload = JSON.stringify({
      title: input.title,
      body: input.body,
      icon: "/icon-192.png?v=2",
      badge: "/badge-96.png?v=2",
      url: input.url,
      tag: input.tag || `walink-inv-${Date.now()}`,
      renotify: true,
    });

    await webpush.sendNotification(subscription, payload, {
      TTL: 86400,
      urgency: "high",
    });

    return { sent: true, expired: false };
  } catch (error: unknown) {
    const statusCode =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : null;

    const expired =
      statusCode === 401 ||
      statusCode === 403 ||
      statusCode === 404 ||
      statusCode === 410;

    if (!expired) {
      console.warn(
        `[WebPush Merchant] Delivery warning (status=${statusCode ?? "unknown"}):`,
        error
      );
    }

    return { sent: false, expired };
  }
}
