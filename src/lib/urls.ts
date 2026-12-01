/**
 * Centralized Multi-Tenant Subdomain URL Routing Utility (Walink Platform)
 * Ensures seamless cross-origin navigation between isolated subdomains:
 * - walink.ma: Public Landing & Marketing
 * - wadmin.walink.ma: Super Admin
 * - wstore.walink.ma: Merchant Dashboard
 * - wclient.walink.ma: Customer Pass Hub
 * - wjoin.walink.ma: Customer Onboarding
 */

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Returns the public merchant store dashboard URL
 */
export function getStoreUrl(slug: string): string {
  const cleanSlug = encodeURIComponent(slug.trim());
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wstore.walink.ma/m/${cleanSlug}`;
    }
    return `/m/${cleanSlug}`;
  }
  return isProduction()
    ? `https://wstore.walink.ma/m/${cleanSlug}`
    : `/m/${cleanSlug}`;
}

/**
 * Returns the customer registration / smart stand URL
 */
export function getJoinUrl(slug: string, ref?: string | null): string {
  const cleanSlug = encodeURIComponent(slug.trim());
  const refQuery = ref && /^\d{4}$/.test(ref.trim()) ? `?ref=${ref.trim()}` : "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wjoin.walink.ma/join/${cleanSlug}${refQuery}`;
    }
    return `${window.location.origin}/join/${cleanSlug}${refQuery}`;
  }
  return isProduction()
    ? `https://wjoin.walink.ma/join/${cleanSlug}${refQuery}`
    : `/join/${cleanSlug}${refQuery}`;
}

/**
 * Returns the pre-printed dynamic QR counter stand URL (wjoin.walink.ma/s/CODE)
 */
export function getStandUrl(code: string): string {
  const cleanCode = encodeURIComponent(code.trim().toUpperCase());
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wjoin.walink.ma/s/${cleanCode}`;
    }
    return `${window.location.origin}/s/${cleanCode}`;
  }
  return isProduction()
    ? `https://wjoin.walink.ma/s/${cleanCode}`
    : `/s/${cleanCode}`;
}

/**
 * Returns the static cashier counter self-stamp QR URL (wjoin.walink.ma/stamp/SLUG?k=TOKEN)
 */
export function getSelfStampUrl(slug: string, token: string): string {
  const cleanSlug = encodeURIComponent(slug.trim());
  const cleanToken = encodeURIComponent(token.trim());
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wjoin.walink.ma/stamp/${cleanSlug}?k=${cleanToken}`;
    }
    return `${window.location.origin}/stamp/${cleanSlug}?k=${cleanToken}`;
  }
  return isProduction()
    ? `https://wjoin.walink.ma/stamp/${cleanSlug}?k=${cleanToken}`
    : `/stamp/${cleanSlug}?k=${cleanToken}`;
}

/**
 * Returns the customer digital pass URL
 */
export function getPassUrl(serial: string, lang?: string | null): string {
  const cleanSerial = encodeURIComponent(serial.trim());
  const langQuery = lang && (lang === "ar" || lang === "fr" || lang === "es")
    ? `?lang=${lang}`
    : "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wclient.walink.ma/pass/${cleanSerial}${langQuery}`;
    }
    return `/pass/${cleanSerial}${langQuery}`;
  }
  return isProduction()
    ? `https://wclient.walink.ma/pass/${cleanSerial}${langQuery}`
    : `/pass/${cleanSerial}${langQuery}`;
}

/**
 * Returns the unified multi-store customer wallet URL (wclient.walink.ma/wallet)
 */
export function getWalletUrl(
  lang?: string | null,
  params?: Record<string, string | null | undefined>
): string {
  const sp = new URLSearchParams();
  if (lang && (lang === "ar" || lang === "fr" || lang === "es")) {
    sp.set("lang", lang);
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") {
        sp.set(k, v);
      }
    }
  }
  const qs = sp.toString();
  const suffix = qs ? `?${qs}` : "";

  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wclient.walink.ma/wallet${suffix}`;
    }
    return `/wallet${suffix}`;
  }
  return isProduction()
    ? `https://wclient.walink.ma/wallet${suffix}`
    : `/wallet${suffix}`;
}

/**
 * Returns the universal stealth referral invite URL (wjoin.walink.ma/invite/CODE)
 */
export function getInviteUrl(code: string): string {
  const cleanCode = encodeURIComponent(code.trim().toUpperCase());
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wjoin.walink.ma/invite/${cleanCode}`;
    }
    return `${window.location.origin}/invite/${cleanCode}`;
  }
  return isProduction()
    ? `https://wjoin.walink.ma/invite/${cleanCode}`
    : `/invite/${cleanCode}`;
}

/**
 * Returns the Super Admin portal URL
 */
export function getAdminUrl(path: string = ""): string {
  const cleanPath = path.startsWith("/") ? path : path ? `/${path}` : "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://wadmin.walink.ma/admin${cleanPath}`;
    }
    return `/admin${cleanPath}`;
  }
  return isProduction()
    ? `https://wadmin.walink.ma/admin${cleanPath}`
    : `/admin${cleanPath}`;
}

/**
 * Returns the main public landing page URL
 */
export function getMainUrl(path: string = ""): string {
  const cleanPath = path.startsWith("/") ? path : path ? `/${path}` : "";
  if (typeof window !== "undefined") {
    const host = window.location.hostname.toLowerCase();
    if (host.includes("walink.ma")) {
      return `https://walink.ma${cleanPath}`;
    }
    return cleanPath || "/";
  }
  return isProduction()
    ? `https://walink.ma${cleanPath}`
    : cleanPath || "/";
}
