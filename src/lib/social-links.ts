export type SocialPlatformKey = "instagram" | "facebook" | "tiktok" | "menu";

export type SocialLinkNormalizationResult =
  | { ok: true; value: string | null }
  | { ok: false; error: "UNSAFE_PROTOCOL" | "INVALID_URL" };

export type WhatsAppNormalizationResult =
  | { ok: true; value: string | null }
  | { ok: false; error: "UNSAFE_PROTOCOL" | "INVALID_WHATSAPP" };

const UNSAFE_SCHEME_REGEX =
  /^\s*(javascript|data|vbscript|file|blob|about):/i;

const PLACEHOLDER_SOCIAL_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "facebook.com",
  "www.facebook.com",
  "fb.com",
  "www.fb.com",
  "tiktok.com",
  "www.tiktok.com",
]);

const WHATSAPP_HOSTS = new Set([
  "wa.me",
  "www.wa.me",
  "api.whatsapp.com",
  "chat.whatsapp.com",
  "whatsapp.com",
  "www.whatsapp.com",
]);

export function sanitizeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || UNSAFE_SCHEME_REGEX.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeSafeExternalHref(raw?: string | null): string | null {
  return sanitizeHttpUrl(raw);
}

function hasHttpScheme(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

function stripLeadingSlashes(value: string): string {
  let out = value;
  while (out.startsWith("/")) {
    out = out.slice(1);
  }
  return out;
}

export function isPlaceholderSocialRootUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    const cleanPath = parsed.pathname.split("/").filter(Boolean).join("/");
    return (
      PLACEHOLDER_SOCIAL_HOSTS.has(host) &&
      cleanPath === "" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

export function isRealExternalUrl(raw?: string | null): boolean {
  const safe = sanitizeSafeExternalHref(raw);
  if (!safe) return false;
  return !isPlaceholderSocialRootUrl(safe);
}

export function normalizeSocialUrl(
  raw: unknown,
  platform: SocialPlatformKey
): SocialLinkNormalizationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > 300) {
    return { ok: false, error: "INVALID_URL" };
  }
  if (UNSAFE_SCHEME_REGEX.test(trimmed)) {
    return { ok: false, error: "UNSAFE_PROTOCOL" };
  }

  let candidate = trimmed;

  if (trimmed.startsWith("@")) {
    const handle = trimmed.slice(1).trim();
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(handle)) {
      return { ok: false, error: "INVALID_URL" };
    }
    if (platform === "instagram") {
      candidate = `https://instagram.com/${handle}`;
    } else if (platform === "tiktok") {
      candidate = `https://tiktok.com/@${handle}`;
    } else if (platform === "facebook") {
      candidate = `https://facebook.com/${handle}`;
    } else {
      return { ok: false, error: "INVALID_URL" };
    }
  } else if (!hasHttpScheme(trimmed)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      return { ok: false, error: "UNSAFE_PROTOCOL" };
    }
    candidate = `https://${stripLeadingSlashes(trimmed)}`;
  }

  const safe = sanitizeSafeExternalHref(candidate);
  if (!safe) {
    return { ok: false, error: "INVALID_URL" };
  }
  if (isPlaceholderSocialRootUrl(safe)) {
    return { ok: true, value: null };
  }
  return { ok: true, value: safe };
}

export function normalizeWhatsAppUrl(raw: unknown): WhatsAppNormalizationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > 300) {
    return { ok: false, error: "INVALID_WHATSAPP" };
  }
  if (UNSAFE_SCHEME_REGEX.test(trimmed)) {
    return { ok: false, error: "UNSAFE_PROTOCOL" };
  }

  const lower = trimmed.toLowerCase();
  const hostPrefix = lower.split("/")[0] || "";
  const looksLikeUrl =
    hasHttpScheme(trimmed) ||
    WHATSAPP_HOSTS.has(hostPrefix);

  if (looksLikeUrl) {
    const candidate = hasHttpScheme(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const safe = sanitizeSafeExternalHref(candidate);
    if (!safe) {
      return { ok: false, error: "INVALID_WHATSAPP" };
    }
    try {
      const parsed = new URL(safe);
      if (!WHATSAPP_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { ok: false, error: "INVALID_WHATSAPP" };
      }
      return { ok: true, value: safe };
    } catch {
      return { ok: false, error: "INVALID_WHATSAPP" };
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return { ok: false, error: "UNSAFE_PROTOCOL" };
  }

  // Phone input: support Moroccan local (05/06/07XXXXXXXX) and international numbers
  let compact = trimmed.replace(/[\s().-]/g, "");
  if (compact.startsWith("00")) {
    compact = `+${compact.slice(2)}`;
  }

  const digits = compact.replace(/\D/g, "");
  if (
    !digits ||
    !/^\+?[0-9]+$/.test(compact) ||
    digits.length < 8 ||
    digits.length > 15
  ) {
    return { ok: false, error: "INVALID_WHATSAPP" };
  }

  const internationalDigits =
    !compact.startsWith("+") && /^0[5-8]\d{8}$/.test(digits)
      ? `212${digits.slice(1)}`
      : digits;

  return { ok: true, value: `https://wa.me/${internationalDigits}` };
}
