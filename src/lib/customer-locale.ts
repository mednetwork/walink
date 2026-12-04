import type { Locale } from "@/lib/i18n/translations";

export const CUSTOMER_LOCALE_KEY = "walink_customer_locale";
export const CUSTOMER_LOCALE_MANUAL_KEY = "walink_customer_locale_manual";

export function isSupportedCustomerLocale(value: unknown): value is Locale {
  return value === "ar" || value === "fr" || value === "es";
}

export function resolveDeviceLocaleFromString(raw?: string | null): Locale {
  if (!raw) return "fr";
  const primary = raw.split(",")[0]?.trim().split(";")[0]?.toLowerCase() ?? "";
  if (primary.startsWith("ar")) return "ar";
  if (primary.startsWith("es")) return "es";
  if (primary.startsWith("fr")) return "fr";
  return "fr";
}

export function resolveClientCustomerLocale(
  initialFallback: Locale = "fr"
): Locale {
  if (typeof window === "undefined") {
    return initialFallback;
  }

  const params = new URLSearchParams(window.location.search);
  const urlLang = params.get("lang");
  if (isSupportedCustomerLocale(urlLang)) {
    return urlLang;
  }

  try {
    const manual = localStorage.getItem(CUSTOMER_LOCALE_MANUAL_KEY) === "1";
    const stored = localStorage.getItem(CUSTOMER_LOCALE_KEY);
    if (manual && isSupportedCustomerLocale(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage read restrictions in embedded WebViews
  }

  const primaryLang =
    (typeof navigator !== "undefined" &&
      (navigator.languages?.[0] || navigator.language)) ||
    "";

  return primaryLang
    ? resolveDeviceLocaleFromString(primaryLang)
    : initialFallback;
}

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;

export function hasArabicScript(value: string | null | undefined): boolean {
  return typeof value === "string" && ARABIC_SCRIPT_RE.test(value);
}

/**
 * Preserves French/Spanish/Latin merchant or API text while safely replacing
 * Arabic-script messages with localized fallback copy when viewing in fr/es.
 */
export function resolveLocalizedFeedbackText(
  rawText: string | null | undefined,
  locale: Locale,
  fallbacks: { ar: string; fr: string; es: string }
): string {
  const trimmed = typeof rawText === "string" ? rawText.trim() : "";
  if (!trimmed) {
    return fallbacks[locale] || fallbacks.fr;
  }
  if (locale !== "ar" && ARABIC_SCRIPT_RE.test(trimmed)) {
    return fallbacks[locale] || fallbacks.fr;
  }
  return trimmed;
}
