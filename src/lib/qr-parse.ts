export type ParsedWalinkQr =
  | { kind: "JOIN"; slug: string; ref?: string }
  | { kind: "STAMP"; slug: string; token?: string }
  | { kind: "STAND"; code: string }
  | { kind: "UNKNOWN" };

const ALLOWED_WALINK_HOSTS = new Set([
  "walink.ma",
  "www.walink.ma",
  "wjoin.walink.ma",
  "wclient.walink.ma",
  "wpanel.walink.ma",
  "wadmin.walink.ma",
  "localhost",
  "127.0.0.1",
]);

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg).trim();
  } catch {
    return seg.trim();
  }
}

/**
 * Parses a scanned QR URL (or relative Walink path) into a typed counter target
 * so the in-app camera scanner validates store ownership accurately.
 */
export function parseWalinkQrValue(rawValue: string): ParsedWalinkQr {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed || trimmed.length > 512) {
    return { kind: "UNKNOWN" };
  }

  let parsedUrl: URL;
  try {
    const lower = trimmed.toLowerCase();
    if (trimmed.startsWith("/")) {
      parsedUrl = new URL(trimmed, "https://wjoin.walink.ma");
    } else if (lower.startsWith("https://") || lower.startsWith("http://")) {
      parsedUrl = new URL(trimmed);
    } else if (trimmed.includes("/") && trimmed.includes(".")) {
      parsedUrl = new URL(`https://${trimmed}`);
    } else {
      return { kind: "UNKNOWN" };
    }
  } catch {
    return { kind: "UNKNOWN" };
  }

  const host = parsedUrl.hostname.toLowerCase();
  if (!ALLOWED_WALINK_HOSTS.has(host)) {
    return { kind: "UNKNOWN" };
  }

  const segments = parsedUrl.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length >= 2) {
    const prefix = segments[0].toLowerCase();
    const target = safeDecodeSegment(segments[1]);

    if (prefix === "join" && target) {
      const ref = parsedUrl.searchParams.get("ref")?.trim() || undefined;
      return { kind: "JOIN", slug: target, ref };
    }

    if (prefix === "stamp" && target) {
      const token = parsedUrl.searchParams.get("k")?.trim() || undefined;
      return { kind: "STAMP", slug: target, token };
    }

    if (prefix === "s" && target) {
      return { kind: "STAND", code: target.toUpperCase() };
    }
  }

  return { kind: "UNKNOWN" };
}
