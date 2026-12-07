"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Sparkles,
  Smartphone,
  Gift,
  Bell,
  BellRing,
  MapPin,
  Star,
  ExternalLink,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Check,
  CheckCircle2,
  Radio,
  Share2,
  Download,
  Code,
  X,
  Compass,
  Coins,
  Copy,
  Lock,
  Camera,
  CreditCard,
  History,
  Pin,
  Plus,
  LogOut,
  Trash2,
  Globe,
} from "lucide-react";
import WalletPassPreview, { getMerchantLucideIcon } from "@/components/WalletPassPreview";
import { CustomerLocaleHeaderShell } from "@/components/CustomerLocaleFlags";
import CustomerQrScannerModal, {
  SelfStampSuccessPayload,
  WalletCardSummary,
} from "@/components/CustomerQrScannerModal";
import type { CustomerWalletPayload, WalletCardEntry } from "@/lib/customer-session";
import {
  NATIVE_PUSH_RECEIVED_EVENT,
  clearNativeAppBadge,
  getCapacitorPlatform,
  isCapacitorNative,
  triggerNativeHaptic,
  type CapacitorPlatform,
} from "@/lib/native-bridge";
import { formatTimeAgo, formatStamps } from "@/lib/utils";
import {
  formatCashbackBalance,
  formatCleanNumber,
  getPointsUnitLabel,
  normalizeCashbackType,
} from "@/lib/cashback";
import { soundEngine } from "@/lib/sound";
import { Locale, translations, TranslationDictionary } from "@/lib/i18n/translations";
import { getLocalizedRewardName } from "@/lib/i18n/rewards";
import { isRealExternalUrl, sanitizeHttpUrl, sanitizeSafeExternalHref } from "@/lib/social-links";

const MERCHANT_PLACEHOLDER = "{merchant}";
const REWARD_PLACEHOLDER = "{reward}";
import {
  CUSTOMER_LOCALE_KEY,
  CUSTOMER_LOCALE_MANUAL_KEY,
  hasArabicScript,
  resolveClientCustomerLocale,
  resolveLocalizedFeedbackText,
} from "@/lib/customer-locale";
import { getInviteUrl, getJoinUrl } from "@/lib/urls";

interface CustomerData {
  id: string;
  name: string;
  phone: string;
  memberCode: string;
  passSerial: string;
  loyaltyType?: "STAMPS" | "CASHBACK";
  stamps: number;
  cashbackBalance?: number;
  totalCashbackEarned?: number;
  totalSpent?: number;
  totalVisits: number;
  rewardsRedeemed: number;
  isVip?: boolean;
  isActivated?: boolean;
  referredByCode?: string | null;
  referralsCount?: number;
  hasClaimedReviewReward?: boolean;
  lastVisitAt: string | Date;
  walletType: string;
  pushSubscription: string | null;
  failedPinAttempts?: number;
  pinLockedUntil?: string | null;
  createdAt?: string | Date;
}

interface MerchantData {
  id: string;
  name: string;
  slug: string;
  niche: string;
  city: string;
  logoIcon?: string;
  phone?: string | null;
  primaryColor: string;
  bgGradient: string;
  stampsRequired: number;
  rewardName: string;
  customerPrefix: string;
  loyaltyMode?: string;
  cashbackType?: string;
  cashbackRate?: number;
  minCashbackRedeem?: number;
  pointsConversionPoints?: number;
  pointsConversionAmount?: number;
  currency?: string;
  latitude: number | null;
  longitude: number | null;
  radarMessage: string;
  googleMapsUrl: string | null;
  vipVisitsThreshold?: number;
  vipCashbackBonus?: number;
  referralBonus?: number;
  radarZones?: string;
  menuUrl?: string | null;
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  tiktokUrl?: string | null;
  whatsappUrl?: string | null;
  termsText?: string;
  plan?: string;
  autoReview: boolean;
  autoRadar: boolean;
  autoWinback: boolean;
  stampMethod?: string;
  selfStampCooldownHours?: number;
}

interface TransactionData {
  id: string;
  type: string;
  stampsDelta: number;
  billAmount?: number | null;
  cashbackDelta?: number | null;
  note: string | null;
  createdAt: string | Date;
}

function isPhysicalEarnTransaction(tx: TransactionData | undefined): boolean {
  if (!tx) return false;
  if (tx.type !== "STAMP_ADDED" && tx.type !== "CASHBACK_EARNED") {
    return false;
  }
  const note = (tx.note || "").trim();
  if (note.includes("إحالة") || note.includes("صديقك")) {
    return false;
  }
  return true;
}

interface CampaignData {
  id: string;
  title: string;
  message: string;
  createdAt: string | Date;
}

interface NotificationData {
  id: string;
  customerId?: string | null;
  type: string;
  title: string;
  body: string;
  actionUrl: string | null;
  isRead: boolean;
  createdAt: string | Date;
}

export interface CustomerWalletContext {
  identity: CustomerWalletPayload["identity"] | null;
  cards: WalletCardEntry[];
  defaultPassSerial: string | null;
  pinningDefault: boolean;
  locale?: Locale;
  navTab?: "card" | "activity";
  onNavTabChange?: (nextTab: "card" | "activity") => void;
  onLocaleChange?: (nextLocale: Locale) => void;
  onSelectCard: (passSerial: string) => void;
  onPinDefault: (passSerial: string) => void;
  onWalletCardAdded: (card: WalletCardEntry) => void;
  onCardStamped: (payload: SelfStampSuccessPayload) => void;
  onPushSynced?: (subscriptionJson: string) => void;
  onLogout?: () => void;
  onDeleteAccount?: () => Promise<void>;
}

interface CustomerPassHubClientProps {
  initialCustomer: CustomerData;
  initialMerchant: MerchantData;
  initialTransactions: TransactionData[];
  initialCampaign: CampaignData | null;
  initialNotifications?: NotificationData[];
  walletContext?: CustomerWalletContext;
}

interface BannerMeta {
  kind:
  | "welcome"
  | "stamp_added"
  | "reward_unlocked"
  | "reward_redeemed"
  | "cashback_earned"
  | "cashback_redeemed"
  | "push_granted"
  | "pwa_installed"
  | "pwa_already_installed"
  | "promo"
  | "vip"
  | "review"
  | "near_reward"
  | "winback"
  | "radar";
  params?: {
    stampsLeft?: number;
    amount?: string;
    rate?: number;
    currency?: string;
    balance?: string;
    rewardName?: string;
    merchantName?: string;
    customerName?: string;
    campaignTitle?: string;
    campaignMessage?: string;
    isCashback?: boolean;
  };
  customTitle?: Record<Locale, string>;
  customMessage?: Record<Locale, string>;
}

interface NotificationBanner {
  id: string;
  title: string;
  message: string;
  time: string;
  icon: "stamp" | "reward" | "radar" | "gift" | "cashback";
  actionUrl?: string;
  meta?: BannerMeta;
}

function resolveBannerContent(
  banner: NotificationBanner,
  locale: Locale,
  t: TranslationDictionary,
  fallbackMerchant: { name: string; rewardName: string; radarMessage?: string | null },
  fallbackCustomer: { name: string; isActivated?: boolean }
): { title: string; message: string; time: string; actionText: string } {
  const time = t.pass.timeNow;
  const actionText = t.pass.openActionLink;

  if (!banner.meta) {
    return {
      title: banner.title,
      message: banner.message,
      time: banner.time || time,
      actionText,
    };
  }

  const { kind, params, customTitle, customMessage } = banner.meta;

  if (customTitle && customMessage) {
    return {
      title: customTitle[locale] || banner.title,
      message: customMessage[locale] || banner.message,
      time,
      actionText,
    };
  }

  const localizedReward = getLocalizedRewardName(
    params?.rewardName || fallbackMerchant.rewardName,
    locale
  );
  const merchantName = params?.merchantName || fallbackMerchant.name;
  const customerName = params?.customerName || fallbackCustomer.name;

  switch (kind) {
    case "welcome":
      if (fallbackCustomer.isActivated === false) {
        return {
          title:
            locale === "fr"
              ? `Bienvenue chez ${merchantName} ! 🎁`
              : locale === "es"
                ? `¡Bienvenido a ${merchantName}! 🎁`
                : `مرحباً بك في ${merchantName}! 🎁`,
          message:
            locale === "fr"
              ? "Votre carte est prête ! Elle sera activée avec votre bonus dès votre première visite."
              : locale === "es"
                ? "¡Tu tarjeta está lista! Se activará con tu bono en tu primera visita."
                : "بطاقتك جاهزة! سيتم تفعيلها وإضافة مكافأتك الأولى عند زيارتك القادمة للمتجر.",
          time,
          actionText,
        };
      }
      if (params?.isCashback) {
        return {
          title: t.pass.welcomeCashbackTitle.replace(MERCHANT_PLACEHOLDER, merchantName),
          message: t.pass.welcomeCashbackBody
            .replace("{rate}", String(params.rate ?? 10))
            .replace("{balance}", params.balance ?? "0.00")
            .replace("{currency}", params.currency ?? "DH"),
          time,
          actionText,
        };
      }
      return {
        title: t.pass.welcomeStampsTitle.replace(MERCHANT_PLACEHOLDER, merchantName),
        message: t.pass.welcomeStampsBody,
        time,
        actionText,
      };

    case "stamp_added":
      return {
        title: t.pass.stampAddedTitle,
        message: t.pass.stampAddedBody.replace(
          "{left}",
          String(params?.stampsLeft ?? 1)
        ),
        time,
        actionText,
      };

    case "reward_unlocked":
      return {
        title: t.pass.rewardUnlockedTitle,
        message: `${t.pass.rewardUnlockedBody} (${localizedReward})`,
        time,
        actionText,
      };

    case "reward_redeemed":
      return {
        title: t.pass.rewardRedeemedTitle,
        message: t.pass.rewardRedeemedBody.replace("{reward}", localizedReward),
        time,
        actionText,
      };

    case "cashback_earned":
      return {
        title: t.pass.cashbackEarnedTitle,
        message: t.pass.cashbackEarnedBody
          .replace("{amount}", params?.amount ?? "0.00")
          .replace("{rate}", String(params?.rate ?? 10))
          .replace("{currency}", params?.currency ?? "DH")
          .replace("{balance}", params?.balance ?? "0.00"),
        time,
        actionText,
      };

    case "cashback_redeemed":
      return {
        title: t.pass.cashbackRedeemedTitle,
        message: t.pass.cashbackRedeemedBody
          .replace("{amount}", params?.amount ?? "0.00")
          .replace("{currency}", params?.currency ?? "DH")
          .replace("{balance}", params?.balance ?? "0.00"),
        time,
        actionText,
      };

    case "push_granted":
      return {
        title: t.pass.pushGrantedTitle,
        message: t.pass.pushGrantedBody,
        time,
        actionText,
      };

    case "pwa_installed":
      return {
        title: t.pass.pwaInstalledTitle,
        message: t.pass.pwaInstalledBody,
        time,
        actionText,
      };

    case "pwa_already_installed":
      return {
        title: t.pass.pwaAlreadyInstalledTitle,
        message: t.pass.pwaAlreadyInstalledBody,
        time,
        actionText,
      };

    case "vip":
      return {
        title: t.pass.vipUnlockedTitle,
        message: t.pass.vipUnlockedBody.replace("{name}", customerName),
        time,
        actionText,
      };

    case "review":
      return {
        title: t.pass.reviewAlertTitle,
        message: t.pass.reviewAlertBody,
        time,
        actionText,
      };

    case "near_reward":
      return {
        title: t.pass.nearRewardTitle,
        message: t.pass.nearRewardBody
          .replace(REWARD_PLACEHOLDER, localizedReward)
          .replace(MERCHANT_PLACEHOLDER, merchantName),
        time,
        actionText,
      };

    case "winback":
      return {
        title: t.pass.winbackTitle,
        message: t.pass.winbackBody
          .replace("{name}", customerName)
          .replace(MERCHANT_PLACEHOLDER, merchantName),
        time,
        actionText,
      };

    case "radar":
      return {
        title: t.pass.radarAlertTitle,
        message:
          locale !== "ar" && hasArabicScript(fallbackMerchant.radarMessage)
            ? t.pass.radarAlertBody
            : fallbackMerchant.radarMessage || t.pass.radarAlertBody,
        time,
        actionText,
      };

    case "promo": {
      const rawTitle = params?.campaignTitle || "";
      const rawMsg = params?.campaignMessage || banner.message || "";
      return {
        title:
          locale !== "ar" && hasArabicScript(rawTitle)
            ? t.pass.promoBroadcastFallback
            : rawTitle || t.pass.promoBroadcastFallback,
        message:
          locale !== "ar" && hasArabicScript(rawMsg)
            ? locale === "fr"
              ? `Une offre spéciale vous attend chez ${merchantName} !`
              : `¡Una promoción especial te espera en ${merchantName}!`
            : rawMsg,
        time,
        actionText,
      };
    }

    default:
      return {
        title:
          locale !== "ar" && hasArabicScript(banner.title)
            ? t.pass.promoBroadcastFallback
            : banner.title,
        message:
          locale !== "ar" && hasArabicScript(banner.message)
            ? locale === "fr"
              ? `Nouvelle mise à jour de votre carte chez ${merchantName}.`
              : `Nueva actualización de tu tarjeta en ${merchantName}.`
            : banner.message,
        time,
        actionText,
      };
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

function isStandaloneNavigator(nav: Navigator): nav is NavigatorWithStandalone {
  return "standalone" in nav;
}

function createAbortSignalTimeout(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

function extractPushEndpoint(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      parsed &&
      typeof parsed === "object" &&
      "endpoint" in parsed &&
      typeof parsed.endpoint === "string"
    ) {
      return parsed.endpoint;
    }
    return null;
  } catch {
    return null;
  }
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function OfficialGoogleWalletIcon({ className = "w-10 h-8" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 50 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="5" y="3" width="40" height="24" rx="4" fill="#EA4335" />
      <rect x="5" y="6.5" width="40" height="22" rx="4" fill="#FBBC04" />
      <rect x="5" y="10" width="40" height="20" rx="4" fill="#34A853" />
      <path
        d="M5 15C5 12.7909 6.79086 11 9 11H41C43.2091 11 45 12.7909 45 15V29C45 31.2091 43.2091 33 41 33H9C6.79086 33 5 31.2091 5 29V15Z"
        fill="#4285F4"
      />
      <path
        d="M9 15H41V19C41 19 35 21 25 21C15 21 9 19 9 19V15Z"
        fill="#1A73E8"
        opacity="0.85"
      />
    </svg>
  );
}

function OfficialAppleWalletIcon({ className = "w-10 h-8" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 52 38" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="4" y="2" width="44" height="26" rx="4" fill="#007AFF" />
      <rect x="4" y="5.5" width="44" height="24" rx="4" fill="#FF9500" />
      <rect x="4" y="9" width="44" height="22" rx="4" fill="#FFCC00" />
      <rect x="4" y="12.5" width="44" height="20" rx="4" fill="#34C759" />
      <path
        d="M4 16C4 13.7909 5.79086 12 8 12H44C46.2091 12 48 13.7909 48 16V32C48 34.2091 46.2091 36 44 36H8C5.79086 36 4 34.2091 4 32V16Z"
        fill="#E5E5EA"
      />
      <path
        d="M19 12C19 15.866 22.134 19 26 19C29.866 19 33 15.866 33 12H19Z"
        fill="#FF3B30"
      />
    </svg>
  );
}

function getBroadcastReadStorageKey(passSerial: string): string {
  return `walink_read_broadcast_${passSerial}`;
}

function readAcknowledgedBroadcastIds(passSerial: string): Set<string> {
  if (typeof window === "undefined") {
    return new Set();
  }
  try {
    const raw = localStorage.getItem(getBroadcastReadStorageKey(passSerial));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
    );
  } catch {
    return new Set();
  }
}

function persistAcknowledgedBroadcastIds(passSerial: string, ids: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(Array.from(ids).slice(-60));
    localStorage.setItem(getBroadcastReadStorageKey(passSerial), serialized);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function isSafeNotificationActionUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.startsWith("/admin")) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "walink.ma" || host.endsWith(".walink.ma")) {
      return parsed.pathname !== "/admin" && !parsed.pathname.startsWith("/admin/");
    }
    return true;
  } catch {
    return false;
  }
}

function resolveNotificationItemDisplay(
  item: NotificationData,
  locale: Locale,
  merchant: MerchantData
): { title: string; body: string } {
  if (locale === "ar") {
    return { title: item.title, body: item.body };
  }
  const localizedReward = getLocalizedRewardName(merchant.rewardName, locale);
  const isPointsMode = normalizeCashbackType(merchant.cashbackType) === "POINTS";
  if (item.type === "STAMP") {
    return {
      title:
        locale === "fr"
          ? "Nouveau tampon ajouté ! 🎉"
          : "¡Nuevo sello añadido! 🎉",
      body:
        locale === "fr"
          ? `Merci de votre visite ! Présentez votre carte pour débloquer ${localizedReward}.`
          : `¡Gracias por tu visita! Muestra tu tarjeta para desbloquear ${localizedReward}.`,
    };
  }
  if (item.type === "REWARD") {
    return {
      title:
        locale === "fr"
          ? "Félicitations pour votre récompense ! 🎁"
          : "¡Felicidades por tu recompensa! 🎁",
      body:
        locale === "fr"
          ? `Votre récompense (${localizedReward}) est prête chez ${merchant.name} !`
          : `¡Tu recompensa (${localizedReward}) está lista en ${merchant.name}!`,
    };
  }
  if (item.type === "CASHBACK") {
    const pointsLabel = getPointsUnitLabel(locale);
    return {
      title:
        locale === "fr"
          ? isPointsMode
            ? `Mise à jour de vos ${pointsLabel} ! 🪙`
            : "Mise à jour du Cashback ! 💰"
          : isPointsMode
            ? `¡Actualización de tus ${pointsLabel}! 🪙`
            : "¡Actualización de Cashback! 💰",
      body: /[\u0600-\u06FF]/.test(item.body)
        ? locale === "fr"
          ? isPointsMode
            ? `Votre solde de ${pointsLabel} a été mis à jour.`
            : "Votre solde de cashback a été mis à jour."
          : isPointsMode
            ? `Tu saldo de ${pointsLabel} ha sido actualizado.`
            : "Tu saldo de cashback ha sido actualizado."
        : item.body,
    };
  }
  if (item.type === "REVIEW") {
    return {
      title:
        locale === "fr"
          ? `Votre avis compte pour ${merchant.name} ⭐`
          : `Tu opinión importa para ${merchant.name} ⭐`,
      body:
        locale === "fr"
          ? "Merci pour votre visite ! Déposez un avis 5 étoiles sur Google Maps."
          : "¡Gracias por tu visita! Deja una reseña de 5 estrellas en Google Maps.",
    };
  }
  if (item.type === "RADAR") {
    return {
      title: merchant.name,
      body:
        locale === "fr"
          ? "Vous êtes à proximité ! Passez nous rendre visite."
          : "¡Estás cerca! Ven a visitarnos.",
    };
  }
  if (item.type === "WINBACK") {
    return {
      title: locale === "fr" ? "Vous nous manquez ! 🎁" : "¡Te extrañamos! 🎁",
      body:
        locale === "fr"
          ? `Passez chez ${merchant.name} cette semaine et profitez d'un avantage fidélité.`
          : `¡Visita ${merchant.name} esta semana y aprovecha un beneficio de fidelidad!`,
    };
  }
  if (item.type === "NEAR_REWARD") {
    return {
      title:
        locale === "fr"
          ? "Plus qu'un seul tampon ! ☕"
          : "¡Solo te falta un sello! ☕",
      body:
        locale === "fr"
          ? `Plus qu'un seul tampon pour obtenir ${localizedReward} chez ${merchant.name} !`
          : `¡Solo te falta un sello para conseguir ${localizedReward} en ${merchant.name}!`,
    };
  }
  if (item.type === "BIRTHDAY") {
    return {
      title:
        locale === "fr"
          ? "Joyeux anniversaire ! 🎂"
          : "¡Feliz cumpleaños! 🎂",
      body:
        locale === "fr"
          ? `${merchant.name} vous souhaite un joyeux anniversaire avec un avantage fidélité.`
          : `${merchant.name} te desea un feliz cumpleaños con un beneficio de fidelidad.`,
    };
  }
  if (item.type === "REFERRAL" || item.type === "REFERRAL_BONUS") {
    return {
      title:
        locale === "fr"
          ? "Bonus parrainage reçu ! 🎁"
          : "¡Bono por invitación recibido! 🎁",
      body:
        locale === "fr"
          ? `Votre bonus de parrainage a été ajouté sur votre carte ${merchant.name}.`
          : `Tu bono por invitación se ha añadido a tu tarjeta de ${merchant.name}.`,
    };
  }
  if (item.type === "VIP") {
    return {
      title:
        locale === "fr"
          ? "Statut VIP Gold débloqué ! 👑"
          : "¡Nivel VIP Oro desbloqueado! 👑",
      body:
        locale === "fr"
          ? `Félicitations ! Vous profitez désormais des avantages VIP chez ${merchant.name}.`
          : `¡Felicidades! Ahora disfrutas de ventajas VIP en ${merchant.name}.`,
    };
  }
  return {
    title: hasArabicScript(item.title)
      ? locale === "fr"
        ? `Offre spéciale • ${merchant.name}`
        : `Promoción especial • ${merchant.name}`
      : item.title,
    body: hasArabicScript(item.body)
      ? locale === "fr"
        ? `Une nouvelle offre ou actualité est disponible chez ${merchant.name}.`
        : `Hay una nueva oferta o novedad disponible en ${merchant.name}.`
      : item.body,
  };
}

export default function CustomerPassHubClient({
  initialCustomer,
  initialMerchant,
  initialTransactions,
  initialCampaign,
  initialNotifications = [],
  walletContext,
}: CustomerPassHubClientProps) {
  const [customer, setCustomer] = useState<CustomerData>(initialCustomer);
  const customerRef = useRef<CustomerData>(initialCustomer);

  useEffect(() => {
    customerRef.current = customer;
  }, [customer]);
  const [merchant, setMerchant] = useState<MerchantData>(initialMerchant);
  const [transactions, setTransactions] =
    useState<TransactionData[]>(initialTransactions);
  const [latestCampaign, setLatestCampaign] =
    useState<CampaignData | null>(initialCampaign);

  // Single source of truth for locale: embedded MultiStoreWalletShell state > standalone client locale
  const [standaloneLocale, setStandaloneLocale] = useState<Locale>("fr");
  const locale: Locale = walletContext?.locale ?? standaloneLocale;

  useEffect(() => {
    if (walletContext?.locale) {
      if (typeof document !== "undefined") {
        document.documentElement.lang = walletContext.locale;
        document.documentElement.dir = walletContext.locale === "ar" ? "rtl" : "ltr";
      }
      return;
    }
    const initialLocale: Locale = resolveClientCustomerLocale("fr");
    if (typeof document !== "undefined") {
      document.documentElement.lang = initialLocale;
      document.documentElement.dir = initialLocale === "ar" ? "rtl" : "ltr";
    }
    setStandaloneLocale(initialLocale);
  }, [walletContext?.locale]);

  const changeLocale = (newLocale: Locale) => {
    if (walletContext?.onLocaleChange) {
      walletContext.onLocaleChange(newLocale);
      return;
    }
    setStandaloneLocale(newLocale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = newLocale;
      document.documentElement.dir = newLocale === "ar" ? "rtl" : "ltr";
    }
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(CUSTOMER_LOCALE_KEY, newLocale);
        localStorage.setItem(CUSTOMER_LOCALE_MANUAL_KEY, "1");
      } catch (err) {
        console.warn("localStorage locale update error:", err);
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("lang", newLocale);
        window.history.replaceState({}, "", url.toString());
      } catch {
        // Ignore history.replaceState restrictions in embedded WebViews
      }
    }
  };

  const t = translations[locale] || translations.ar;
  const isRTL = locale === "ar";

  const isCashback = customer.loyaltyType === "CASHBACK";
  const currency = merchant.currency || "DH";
  const cashbackRate = merchant.cashbackRate || 10;
  const MerchantIconComponent = getMerchantLucideIcon(merchant.logoIcon || merchant.niche);

  // Notifications banner stack & Unread Notifications Center
  const [activeBanner, setActiveBanner] = useState<NotificationBanner | null>(null);
  const locallyReadNotifIdsRef = useRef<Set<string>>(new Set());
  const broadcastReadIdsRef = useRef<Set<string>>(new Set());
  const [unreadNotifications, setUnreadNotifications] = useState<NotificationData[]>(
    () => initialNotifications.filter((n) => !n.isRead)
  );
  const [viewedNotifications, setViewedNotifications] = useState<NotificationData[]>([]);
  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false);

  useEffect(() => {
    const savedBroadcasts = readAcknowledgedBroadcastIds(initialCustomer.passSerial);
    broadcastReadIdsRef.current = savedBroadcasts;
    locallyReadNotifIdsRef.current = new Set(savedBroadcasts);
    setUnreadNotifications(
      initialNotifications.filter(
        (n) => !n.isRead && !locallyReadNotifIdsRef.current.has(n.id)
      )
    );
  }, [initialCustomer.passSerial, initialNotifications]);

  const handleOpenNotificationsModal = useCallback(() => {
    const snapshot = unreadNotifications;
    setViewedNotifications(snapshot);
    setIsNotifModalOpen(true);
    void clearNativeAppBadge();

    if (snapshot.length === 0) {
      return;
    }

    for (const item of snapshot) {
      locallyReadNotifIdsRef.current.add(item.id);
      if (item.customerId === null || item.customerId === undefined) {
        broadcastReadIdsRef.current.add(item.id);
      }
    }
    persistAcknowledgedBroadcastIds(
      customerRef.current.passSerial,
      broadcastReadIdsRef.current
    );
    setUnreadNotifications([]);

    void fetch(
      `/api/pass/${encodeURIComponent(customerRef.current.passSerial)}/notifications/read`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
      }
    ).catch(() => {});
  }, [unreadNotifications]);

  const handleCloseNotificationsModal = useCallback(() => {
    setIsNotifModalOpen(false);
    setViewedNotifications([]);
    void clearNativeAppBadge();
  }, []);

  // Modals & Sheets
  const [isAppleWalletLoading, setIsAppleWalletLoading] = useState(false);
  const [isWalletModalOpen, setIsWalletModalOpen] = useState(false);
  const [pkpassJson, setPkpassJson] = useState<Record<string, unknown> | null>(null);
  const [showJsonInspector, setShowJsonInspector] = useState(false);

  // Google Wallet State & Modal
  const [isGoogleWalletLoading, setIsGoogleWalletLoading] = useState(false);
  const [googleWalletModal, setGoogleWalletModal] = useState<{
    isOpen: boolean;
    configured: boolean;
    mode: string;
    saveUrl: string | null;
    previewPayload: {
      loyaltyClass?: Record<string, unknown>;
      loyaltyObject?: Record<string, unknown>;
    } | null;
  }>({
    isOpen: false,
    configured: false,
    mode: "mock",
    saveUrl: null,
    previewPayload: null,
  });
  const [copiedGooglePayload, setCopiedGooglePayload] = useState(false);
  const [showGoogleJsonInspector, setShowGoogleJsonInspector] = useState(false);

  // Rotating Security QR Token
  const [timeToken, setTimeToken] = useState(() =>
    Math.floor(Date.now() / 60000).toString(36)
  );
  const [copiedRef, setCopiedRef] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      const token = Math.floor(now / 60000).toString(36);
      setTimeToken(token);
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  // Push notifications state (requires BOTH OS grant AND verified PushManager subscription)
  const [pushPermission, setPushPermission] = useState<
    "default" | "granted" | "denied" | "unsupported"
  >("default");
  const [hasVerifiedWebPush, setHasVerifiedWebPush] = useState<boolean>(() =>
    Boolean(extractPushEndpoint(initialCustomer.pushSubscription))
  );
  const [isSubscribingPush, setIsSubscribingPush] = useState(false);
  const notificationsEnabled = pushPermission === "granted" && hasVerifiedWebPush;
  const pushPermissionDenied = pushPermission === "denied";

  // Home Screen PWA Installation State (iPhone & Android)
  const [isAndroid, setIsAndroid] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [isIosNonSafari, setIsIosNonSafari] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isNativeApp, setIsNativeApp] = useState(false);
  const [nativePlatform, setNativePlatform] = useState<CapacitorPlatform>("web");
  const [isDeleteAccountModalOpen, setIsDeleteAccountModalOpen] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [copiedPassLink, setCopiedPassLink] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isAndroidInstallModalOpen, setIsAndroidInstallModalOpen] = useState(false);
  const [showPushPopup, setShowPushPopup] = useState(false);
  const [showReviewPopup, setShowReviewPopup] = useState(false);
  const pendingReviewTxIdRef = useRef<string | null>(null);

  // Unified App Shell Bottom Bar & Camera Scanner
  const [appNavTab, setAppNavTab] = useState<"card" | "activity">(
    walletContext?.navTab ?? "card"
  );
  const [activityFilter, setActivityFilter] = useState<"all" | "earned" | "redeemed">("all");
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);

  // Horizontal Card Swipe & Auto-Scroll Chip Refs
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [isSwipingCard, setIsSwipingCard] = useState(false);
  const cardSwipeRef = useRef<{
    startX: number;
    startY: number;
    lastDx: number;
    lockedAxis: "x" | "y" | null;
  } | null>(null);
  const activeCardChipRef = useRef<HTMLButtonElement | null>(null);
  const activeActivityChipRef = useRef<HTMLButtonElement | null>(null);

  const multiCards = walletContext?.cards ?? [];
  const hasMultipleCards = multiCards.length > 1;
  const currentCardIndex = hasMultipleCards
    ? Math.max(
        0,
        multiCards.findIndex((c) => c.customer.passSerial === customer.passSerial)
      )
    : 0;

  useEffect(() => {
    const targetRef =
      appNavTab === "activity" ? activeActivityChipRef : activeCardChipRef;
    targetRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    });
  }, [customer.passSerial, appNavTab]);

  const handleSwitchNavTab = useCallback(
    (nextTab: "card" | "activity") => {
      setAppNavTab(nextTab);
      walletContext?.onNavTabChange?.(nextTab);
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    [walletContext]
  );

  const handleSelectCardWithFeedback = useCallback(
    (passSerial: string) => {
      if (!walletContext || passSerial === customerRef.current.passSerial) {
        return;
      }
      void triggerNativeHaptic("light");
      walletContext.onSelectCard(passSerial);
    },
    [walletContext]
  );

  const handleCardTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!hasMultipleCards || e.touches.length !== 1) return;
      const touch = e.touches[0];
      cardSwipeRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastDx: 0,
        lockedAxis: null,
      };
    },
    [hasMultipleCards]
  );

  const handleCardTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const state = cardSwipeRef.current;
      if (!state || !hasMultipleCards || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;

      if (state.lockedAxis === null) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          state.lockedAxis = "y";
          return;
        }
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          state.lockedAxis = "x";
          setIsSwipingCard(true);
        } else {
          return;
        }
      }

      if (state.lockedAxis !== "x") return;

      state.lastDx = dx;
      const step = isRTL ? (dx > 0 ? 1 : -1) : dx < 0 ? 1 : -1;
      const isPastEdge =
        (currentCardIndex === 0 && step < 0) ||
        (currentCardIndex >= multiCards.length - 1 && step > 0);
      const damped = isPastEdge
        ? Math.max(-28, Math.min(28, dx * 0.25))
        : Math.max(-72, Math.min(72, dx * 0.55));
      setSwipeOffsetX(damped);
    },
    [hasMultipleCards, isRTL, currentCardIndex, multiCards.length]
  );

  const handleCardTouchEnd = useCallback(() => {
    const state = cardSwipeRef.current;
    cardSwipeRef.current = null;
    setIsSwipingCard(false);
    setSwipeOffsetX(0);

    if (!state || state.lockedAxis !== "x" || !hasMultipleCards || !walletContext) {
      return;
    }

    if (Math.abs(state.lastDx) < 48) {
      return;
    }

    const step = isRTL
      ? state.lastDx > 0
        ? 1
        : -1
      : state.lastDx < 0
        ? 1
        : -1;
    const nextIndex = currentCardIndex + step;
    if (nextIndex >= 0 && nextIndex < multiCards.length) {
      handleSelectCardWithFeedback(multiCards[nextIndex].customer.passSerial);
    }
  }, [
    hasMultipleCards,
    walletContext,
    isRTL,
    currentCardIndex,
    multiCards,
    handleSelectCardWithFeedback,
  ]);

  const handleCardTouchCancel = useCallback(() => {
    cardSwipeRef.current = null;
    setIsSwipingCard(false);
    setSwipeOffsetX(0);
  }, []);

  const handleSelfStampSuccess = useCallback(
    (payload: SelfStampSuccessPayload) => {
      const nextCustomer: CustomerData = {
        ...customerRef.current,
        stamps: payload.customer.stamps,
        totalVisits: payload.customer.totalVisits,
        isVip: payload.customer.isVip,
        isActivated: payload.customer.isActivated,
        lastVisitAt: payload.customer.lastVisitAt,
      };
      customerRef.current = nextCustomer;
      setCustomer(nextCustomer);

      setTransactions((prev) => {
        const deduped = prev.filter((item) => item.id !== payload.transaction.id);
        return [payload.transaction, ...deduped].slice(0, 12);
      });

      walletContext?.onCardStamped(payload);
      void triggerNativeHaptic("success");

      const stampsLeft = Math.max(
        0,
        merchant.stampsRequired - payload.customer.stamps
      );

      if (!isNativeApp && !isCapacitorNative()) {
        setActiveBanner({
          id: `selfstamp-${payload.transaction.id}`,
          icon: payload.isRewardUnlocked ? "reward" : "stamp",
          title: merchant.name,
          message: payload.message,
          time: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
          meta: {
            kind: payload.isRewardUnlocked ? "reward_unlocked" : "stamp_added",
            params: {
              stampsLeft,
              rewardName: merchant.rewardName,
              merchantName: merchant.name,
            },
          },
        });
      }

      if (
        merchant.plan !== "STARTER" &&
        merchant.autoReview &&
        Boolean(merchant.googleMapsUrl && merchant.googleMapsUrl.trim()) &&
        nextCustomer.isActivated === true &&
        !nextCustomer.hasClaimedReviewReward &&
        payload.transaction?.id
      ) {
        pendingReviewTxIdRef.current = payload.transaction.id;
      }
    },
    [
      isNativeApp,
      merchant.autoReview,
      merchant.googleMapsUrl,
      merchant.name,
      merchant.plan,
      merchant.rewardName,
      merchant.stampsRequired,
      walletContext,
    ]
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const ua = navigator.userAgent || "";
      const isAndroidDevice = /android/i.test(ua);
      const isIosDevice = /\b(iphone|ipad|ipod)\b/i.test(ua) && !isAndroidDevice;
      const isNonSafariIos =
        isIosDevice &&
        /(CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|WhatsApp|Snapchat|Line\/|MicroMessenger)/i.test(
          ua
        );

      setIsAndroid(isAndroidDevice);
      setIsIos(isIosDevice);
      setIsIosNonSafari(isNonSafariIos);

      // Detect standalone display mode across Capacitor native, iOS WebClips, and PWAs
      const nativeRuntime = isCapacitorNative();
      setIsNativeApp(nativeRuntime);
      setNativePlatform(getCapacitorPlatform());
      const isStandaloneMode =
        nativeRuntime ||
        Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches) ||
        (isStandaloneNavigator(navigator) && navigator.standalone === true);
      setIsStandalone(isStandaloneMode);

      if ("Notification" in window) {
        const perm = Notification.permission;
        setPushPermission(perm);
      } else {
        setPushPermission("unsupported");
      }

      if (isStandaloneMode) {
        setIsInstalled(true);
      }

      // Preserve unified /api/wallet/manifest when running inside /wallet; inject per-pass manifest only on /pass/[serial]
      if (window.location.pathname !== "/wallet") {
        const existingLink = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
        const manifestUrl = `/api/pass/${customer.passSerial}/manifest`;
        if (existingLink) {
          existingLink.href = manifestUrl;
        } else {
          const link = document.createElement("link");
          link.rel = "manifest";
          link.href = manifestUrl;
          document.head.appendChild(link);
        }
      }

      const handleBeforeInstallPrompt = (e: Event) => {
        e.preventDefault();
        setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
      };

      const handleAppInstalled = () => {
        setIsInstalled(true);
        setDeferredInstallPrompt(null);
      };

      window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.addEventListener("appinstalled", handleAppInstalled);

      return () => {
        window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
        window.removeEventListener("appinstalled", handleAppInstalled);
      };
    }
  }, [customer.passSerial]);

  const prevStampsRef = useRef<number>(initialCustomer.stamps);
  const prevRewardsRef = useRef<number>(initialCustomer.rewardsRedeemed);
  const prevCashbackRef = useRef<number>(initialCustomer.cashbackBalance || 0);

  // Storage-backed Campaign & Notification pointers (prevents duplicate alerts on PWA reload)
  const getInitialCampaignId = (): string | null => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(`walink_campaign_${initialCustomer.passSerial}`);
        if (saved) return saved;
      } catch {
        // ignore
      }
    }
    return initialCampaign?.id || null;
  };

  const getInitialNotificationId = (): string | null => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(`walink_notif_${initialCustomer.passSerial}`);
        if (saved) return saved;
      } catch {
        // ignore
      }
    }
    return initialNotifications.length > 0 ? initialNotifications[0].id : null;
  };

  const prevCampaignIdRef = useRef<string | null>(getInitialCampaignId());
  const lastKnownNotificationIdRef = useRef<string | null>(getInitialNotificationId());

  const urlBase64ToUint8Array = useCallback((base64String: string): ArrayBuffer => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const bytes = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) {
      bytes[i] = rawData.charCodeAt(i);
    }
    return bytes.buffer;
  }, []);

  const subscribeToCryptographicWebPush = useCallback(async (): Promise<boolean> => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      setHasVerifiedWebPush(false);
      return false;
    }

    try {
      const keyRes = await fetch(
        `/api/pass/${encodeURIComponent(customer.passSerial)}/subscribe`,
        { signal: createAbortSignalTimeout(8000) }
      );
      if (!keyRes.ok) {
        setHasVerifiedWebPush(false);
        return false;
      }
      const keyData = (await keyRes.json()) as { vapidPublicKey?: string };
      if (!keyData.vapidPublicKey) {
        setHasVerifiedWebPush(false);
        return false;
      }

      const expectedKeyBytes = new Uint8Array(
        urlBase64ToUint8Array(keyData.vapidPublicKey)
      );

      const reg = await navigator.serviceWorker.ready;
      if (!reg?.pushManager) {
        setHasVerifiedWebPush(false);
        return false;
      }

      let subscription = await reg.pushManager.getSubscription();
      if (subscription && subscription.options?.applicationServerKey) {
        const existingKeyBytes = new Uint8Array(
          subscription.options.applicationServerKey
        );
        if (!uint8ArraysEqual(existingKeyBytes, expectedKeyBytes)) {
          await subscription.unsubscribe().catch(() => false);
          subscription = null;
        }
      }

      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKeyBytes.buffer,
        });
      }

      if (!subscription) {
        setHasVerifiedWebPush(false);
        return false;
      }

      const storedEndpoint = extractPushEndpoint(customerRef.current.pushSubscription);
      if (storedEndpoint && storedEndpoint === subscription.endpoint) {
        setHasVerifiedWebPush(true);
        return true;
      }

      const subRes = await fetch(
        `/api/pass/${encodeURIComponent(customer.passSerial)}/subscribe`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: createAbortSignalTimeout(8000),
          body: JSON.stringify({
            pushSubscription: subscription.toJSON(),
            walletType:
              customer.walletType === "APPLE" || customer.walletType === "GOOGLE"
                ? customer.walletType
                : "WEBPASS",
          }),
        }
      );

      if (subRes.ok) {
        const subJson = JSON.stringify(subscription.toJSON());
        setHasVerifiedWebPush(true);
        setCustomer((prev) => ({ ...prev, pushSubscription: subJson }));
        walletContext?.onPushSynced?.(subJson);
        return true;
      }

      setHasVerifiedWebPush(false);
      return false;
    } catch (err) {
      console.warn("Web Push subscription setup skipped:", err);
      setHasVerifiedWebPush(false);
      return false;
    }
  }, [
    customer.passSerial,
    customer.walletType,
    urlBase64ToUint8Array,
    walletContext,
  ]);

  // Register PWA Service Worker (no-cache) & verify/heal Web Push subscription
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/api/sw", { scope: "/", updateViaCache: "none" })
        .then(async (reg) => {
          void reg.update().catch(() => { });
          if ("Notification" in window) {
            const perm = Notification.permission;
            setPushPermission(perm);
            if (perm === "granted") {
              const readyReg = await navigator.serviceWorker.ready;
              if (readyReg?.pushManager) {
                const ok = await subscribeToCryptographicWebPush();
                if (ok) {
                  setShowPushPopup(false);
                }
              }
            }
          }
        })
        .catch((err) => {
          console.warn("Service Worker registration warning:", err);
        });
    }
  }, [subscribeToCryptographicWebPush]);

  // Trigger floating iOS 18 glass notification banner + Native OS notification sync (Background only)
  const showBanner = useCallback(
    (banner: NotificationBanner, isExternalRealtimeEvent = false) => {
      if (isExternalRealtimeEvent && (isNativeApp || isCapacitorNative())) {
        // Inside the native iOS/Android Capacitor shell, APNs/FCM presents the real OS
        // system notification banner in both foreground and lock screen; skip the web HTML toast.
        return;
      }

      setActiveBanner(banner);
      if (banner.icon === "reward" || banner.icon === "cashback") {
        soundEngine.playRewardChime();
      } else if (banner.icon === "radar") {
        soundEngine.playRadarPing();
      } else {
        soundEngine.playStampChime();
      }

      // Only forward to Service Worker for Native OS Push when:
      // 1. It is a genuine external real-time event (stamp added by cashier, campaign sent by merchant)
      // 2. AND the browser document is currently in background/hidden (document.visibilityState === "hidden")
      // (When user is actively viewing the page, the in-app glass banner on screen is sufficient;
      // firing OS push while app is open creates duplicate double notifications!)
      if (
        isExternalRealtimeEvent &&
        typeof document !== "undefined" &&
        document.visibilityState === "hidden" &&
        typeof window !== "undefined" &&
        "serviceWorker" in navigator &&
        navigator.serviceWorker.controller
      ) {
        try {
          const resolved = resolveBannerContent(
            banner,
            locale,
            t,
            merchant,
            customerRef.current
          );
          navigator.serviceWorker.controller.postMessage({
            type: "SHOW_NOTIFICATION",
            title: resolved.title,
            body: resolved.message,
            lang: locale,
            dir: locale === "ar" ? "rtl" : "ltr",
            url: banner.actionUrl || window.location.pathname,
          });
        } catch (swErr) {
          console.warn("ServiceWorker notification sync warning:", swErr);
        }
      }

      setTimeout(() => {
        setActiveBanner((current) => (current?.id === banner.id ? null : current));
      }, 6000);
    },
    [isNativeApp, locale, merchant, t]
  );

  // Handle Push Permission (Explicit Click Flow + iOS/Android Standalone Support)
  const handleEnablePush = useCallback(async (opts?: { silent?: boolean } | React.MouseEvent) => {
    const silent = Boolean(opts && typeof opts === "object" && "silent" in opts && opts.silent === true);
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      !("PushManager" in window)
    ) {
      if (isIos && !isStandalone) {
        setIsAndroidInstallModalOpen(true);
        return;
      }
      if (!silent) alert(t.pass.browserNoPushSupport);
      return;
    }

    if (Notification.permission === "denied") {
      setPushPermission("denied");
      if (!silent) {
        alert(
          locale === "fr"
            ? "Les notifications sont bloquées sur cet appareil. Ouvrez les paramètres de l'application ou de Chrome > Notifications > Autoriser."
            : locale === "es"
              ? "Las notificaciones están bloqueadas. Ve a Ajustes de la app o Chrome > Notificaciones > Permitir."
              : "الإشعارات محظورة على هذا الجهاز. افتح إعدادات التطبيق أو المتصفح > الإشعارات > سماح."
        );
      }
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      setPushPermission(permission);

      if (permission === "granted") {
        setIsSubscribingPush(true);
        const upgraded = await subscribeToCryptographicWebPush();
        setIsSubscribingPush(false);

        if (upgraded) {
          setShowPushPopup(false);
          if (typeof window !== "undefined") {
            try {
              sessionStorage.setItem(
                `walink_push_prompt_dismissed_${customer.passSerial}`,
                "1"
              );
            } catch {
              // ignore storage errors
            }
          }
          if (!silent) {
            showBanner({
              id: "push-granted",
              title: t.pass.pushGrantedTitle,
              message: t.pass.pushGrantedBody,
              time: t.pass.timeNow,
              icon: "stamp",
              meta: { kind: "push_granted" },
            });
          }
        } else {
          if (!silent) {
            alert(
              locale === "fr"
                ? "Impossible de finaliser l'abonnement aux notifications. Réessayez dans l'application installée."
                : locale === "es"
                  ? "No se pudo completar el registro de notificaciones. Inténtalo de nuevo desde la app instalada."
                  : "تعذر إكمال ربط إشعارات الشاشة الآن. افتح التطبيق من الشاشة الرئيسية واضغط تفعيل مجدداً."
            );
          }
        }
      }
    } catch (err) {
      setIsSubscribingPush(false);
      console.error("Notification permission error:", err);
    }
  }, [
    isIos,
    isStandalone,
    locale,
    showBanner,
    subscribeToCryptographicWebPush,
    t,
  ]);

  // Handle Direct Home Screen Installation across iPhone & Android with Smart Push Chaining
  const handleInstallHomeScreen = useCallback(async () => {
    if (isInstalled) {
      if (
        isStandalone &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        (Notification.permission === "default" || !hasVerifiedWebPush)
      ) {
        setShowPushPopup(true);
      }
      showBanner({
        id: "already-installed",
        title: t.pass.pwaAlreadyInstalledTitle,
        message: t.pass.pwaAlreadyInstalledBody,
        time: t.pass.timeNow,
        icon: "reward",
        meta: { kind: "pwa_already_installed" },
      });
      return;
    }

    if (deferredInstallPrompt) {
      // Case A: Native Chromium install prompt available — call prompt() FIRST on user click
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === "accepted") {
          setIsInstalled(true);
          setDeferredInstallPrompt(null);
          showBanner({
            id: "install-success",
            title: t.pass.pwaInstalledTitle,
            message: t.pass.pwaInstalledBody,
            time: t.pass.timeNow,
            icon: "reward",
            meta: { kind: "pwa_installed" },
          });

          if (typeof window !== "undefined" && "Notification" in window) {
            setPushPermission(Notification.permission);
            if (Notification.permission === "granted") {
              const synced = await subscribeToCryptographicWebPush();
              if (!synced) {
                setShowPushPopup(true);
              }
            } else if (Notification.permission === "default") {
              setShowPushPopup(true);
            }
          }
        }
      } catch (err) {
        console.warn("Failed to prompt install:", err);
        setIsAndroidInstallModalOpen(true);
      }
    } else {
      // Case B: iOS Safari or Android fallback — open unified visual Home Screen installation modal
      setIsAndroidInstallModalOpen(true);
    }
  }, [
    deferredInstallPrompt,
    hasVerifiedWebPush,
    isInstalled,
    isStandalone,
    showBanner,
    subscribeToCryptographicWebPush,
    t,
  ]);

  const isMerchantReviewEligible =
    merchant.plan !== "STARTER" &&
    Boolean(merchant.autoReview) &&
    Boolean(merchant.googleMapsUrl && merchant.googleMapsUrl.trim());

  const triggerReviewPopupForTx = useCallback(
    (txId: string, custSnapshot?: CustomerData) => {
      if (!isMerchantReviewEligible) return;
      const targetCustomer = custSnapshot || customerRef.current;
      if (targetCustomer.isActivated !== true) return;
      if (targetCustomer.hasClaimedReviewReward) return;

      const storageKey = `walink_review_prompt_tx_${targetCustomer.passSerial}`;
      if (typeof window !== "undefined") {
        try {
          if (localStorage.getItem(storageKey) === txId) {
            return;
          }
          localStorage.setItem(storageKey, txId);
        } catch {
          // ignore storage access issues
        }
      }

      setShowPushPopup(false);
      setShowReviewPopup(true);
    },
    [isMerchantReviewEligible]
  );

  const dismissPushPopup = useCallback(() => {
    setShowPushPopup(false);
    if (typeof window !== "undefined") {
      try {
        sessionStorage.setItem(
          `walink_push_prompt_dismissed_${customerRef.current.passSerial}`,
          "1"
        );
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  // Trigger Google Review Popup automatically if card was opened within 10 min of latest physical earn
  useEffect(() => {
    const latestTx = initialTransactions[0];
    if (!isPhysicalEarnTransaction(latestTx)) return;
    const txTime = new Date(latestTx.createdAt).getTime();
    if (!Number.isFinite(txTime)) return;
    const ageMs = Date.now() - txTime;
    if (ageMs >= 0 && ageMs <= 10 * 60 * 1000) {
      triggerReviewPopupForTx(latestTx.id, initialCustomer);
    }
  }, [initialCustomer, initialTransactions, triggerReviewPopupForTx]);

  // Trigger 2-second Push Notification Popup once per session when notifications are not enabled
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isNativeApp) return;
    if (notificationsEnabled || pushPermissionDenied) return;
    if (pushPermission === "unsupported" && !(isIos && !isStandalone)) return;
    if (
      showReviewPopup ||
      isWalletModalOpen ||
      googleWalletModal.isOpen ||
      isAndroidInstallModalOpen ||
      isQrScannerOpen
    ) {
      return;
    }

    try {
      if (
        sessionStorage.getItem(
          `walink_push_prompt_dismissed_${customer.passSerial}`
        ) === "1"
      ) {
        return;
      }
    } catch {
      // ignore storage errors
    }

    const timer = window.setTimeout(() => {
      if (
        notificationsEnabled ||
        pushPermissionDenied ||
        showReviewPopup ||
        isWalletModalOpen ||
        googleWalletModal.isOpen ||
        isAndroidInstallModalOpen ||
        isQrScannerOpen
      ) {
        return;
      }
      setShowPushPopup(true);
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [
    customer.passSerial,
    googleWalletModal.isOpen,
    isAndroidInstallModalOpen,
    isIos,
    isNativeApp,
    isQrScannerOpen,
    isStandalone,
    isWalletModalOpen,
    notificationsEnabled,
    pushPermission,
    pushPermissionDenied,
    showReviewPopup,
  ]);

  // Adaptive ETag-aware Polling (4s during active counter window, 15s idle; paused when tab hidden)
  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();
    let lastEtag: string | null = null;
    let activeUntilMs = Date.now() + 60_000;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const clearScheduledPoll = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleNextPoll = () => {
      clearScheduledPoll();
      if (!isMounted) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      const nextDelayMs = Date.now() < activeUntilMs ? 4_000 : 15_000;
      timerId = setTimeout(() => {
        void fetchLatestPass();
      }, nextDelayMs);
    };

    const fetchLatestPass = async (forceBurst: boolean = false) => {
      if (!isMounted) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      if (forceBurst) {
        activeUntilMs = Date.now() + 60_000;
      }
      if (inFlight) {
        scheduleNextPoll();
        return;
      }
      inFlight = true;

      try {
        const headers: Record<string, string> = {};
        if (lastEtag) {
          headers["If-None-Match"] = lastEtag;
        }
        const res = await fetch(`/api/pass/${initialCustomer.passSerial}?lang=${locale}`, {
          signal: controller.signal,
          cache: "no-store",
          headers,
        });

        if (res.status === 304) {
          return;
        }

        if (!res.ok) return;
        const responseEtag = res.headers.get("etag");
        if (responseEtag) {
          lastEtag = responseEtag;
        }
        const data = await res.json();

        if (isMounted && data.customer) {
          const newStamps = data.customer.stamps;
          const oldStamps = prevStampsRef.current;
          const newRewards = data.customer.rewardsRedeemed;
          const oldRewards = prevRewardsRef.current;
          const newCashback = Number(data.customer.cashbackBalance || 0);
          const oldCashback = prevCashbackRef.current;

          // 1. Detect New Stamp Added
          if (newStamps > oldStamps) {
            prevStampsRef.current = newStamps;
            if (newStamps >= merchant.stampsRequired) {
              showBanner({
                id: `reward-unlocked-${Date.now()}`,
                title: t.pass.rewardUnlockedTitle,
                message: `${t.pass.rewardUnlockedBody} (${getLocalizedRewardName(
                  merchant.rewardName,
                  locale
                )})`,
                time: t.pass.timeNow,
                icon: "reward",
                meta: {
                  kind: "reward_unlocked",
                  params: { rewardName: merchant.rewardName },
                },
              }, true);
            } else {
              const stampsLeft = merchant.stampsRequired - newStamps;
              showBanner({
                id: `stamp-added-${Date.now()}`,
                title: t.pass.stampAddedTitle,
                message: t.pass.stampAddedBody.replace(
                  "{left}",
                  String(stampsLeft)
                ),
                time: t.pass.timeNow,
                icon: "stamp",
                meta: {
                  kind: "stamp_added",
                  params: { stampsLeft },
                },
              }, true);
            }

            const latestTx = Array.isArray(data.transactions)
              ? (data.transactions[0] as TransactionData | undefined)
              : undefined;
            if (isPhysicalEarnTransaction(latestTx)) {
              triggerReviewPopupForTx(
                latestTx?.id ||
                `stamp-${data.customer.passSerial}-${newStamps}-${data.customer.totalVisits}`,
                data.customer
              );
            }

            // Sync notification ID to prevent double firing duplicate DB notification
            if (Array.isArray(data.notifications) && data.notifications.length > 0) {
              lastKnownNotificationIdRef.current = data.notifications[0].id;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`walink_notif_${initialCustomer.passSerial}`, data.notifications[0].id);
                } catch {
                  // ignore
                }
              }
            }
          } else {
            prevStampsRef.current = newStamps;
          }

          // 2. Detect Reward Redeemed
          if (newRewards > oldRewards) {
            prevRewardsRef.current = newRewards;
            showBanner({
              id: `reward-redeemed-${Date.now()}`,
              title: t.pass.rewardRedeemedTitle,
              message: t.pass.rewardRedeemedBody.replace(
                "{reward}",
                getLocalizedRewardName(merchant.rewardName, locale)
              ),
              time: t.pass.timeNow,
              icon: "reward",
              meta: {
                kind: "reward_redeemed",
                params: { rewardName: merchant.rewardName },
              },
            }, true);

            if (Array.isArray(data.notifications) && data.notifications.length > 0) {
              lastKnownNotificationIdRef.current = data.notifications[0].id;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`walink_notif_${initialCustomer.passSerial}`, data.notifications[0].id);
                } catch {
                  // ignore
                }
              }
            }
          } else {
            prevRewardsRef.current = newRewards;
          }

          // 3. Detect Cashback Earned or Redeemed
          if (Math.abs(newCashback - oldCashback) >= 0.01) {
            const isPoints = normalizeCashbackType(merchant.cashbackType) === "POINTS";
            if (newCashback > oldCashback) {
              const rawGained = Number((newCashback - oldCashback).toFixed(2));
              const gainedStr = formatCashbackBalance(rawGained, merchant.cashbackType, currency, locale);
              const newBalStr = formatCashbackBalance(newCashback, merchant.cashbackType, currency, locale);
              showBanner({
                id: `cashback-earned-${Date.now()}`,
                title: isPoints
                  ? locale === "fr"
                    ? "Points ajoutés ! 🪙"
                    : locale === "es"
                      ? "¡Puntos añadidos! 🪙"
                      : "تمت إضافة نقاط جديدة! 🪙"
                  : t.pass.cashbackEarnedTitle,
                message: isPoints
                  ? locale === "fr"
                    ? `+${gainedStr} ajoutés. Nouveau solde : ${newBalStr}.`
                    : locale === "es"
                      ? `+${gainedStr} añadidos. Nuevo saldo: ${newBalStr}.`
                      : `تمت إضافة +${gainedStr}. رصيدك الحالي: ${newBalStr}.`
                  : t.pass.cashbackEarnedBody
                    .replace("{amount}", rawGained.toFixed(2))
                    .replace("{rate}", String(cashbackRate))
                    .replace("{currency}", currency)
                    .replace("{balance}", newCashback.toFixed(2)),
                time: t.pass.timeNow,
                icon: "cashback",
                meta: {
                  kind: "cashback_earned",
                  params: {
                    amount: isPoints ? formatCleanNumber(rawGained) : rawGained.toFixed(2),
                    rate: cashbackRate,
                    currency: isPoints ? getPointsUnitLabel(locale) : currency,
                    balance: isPoints ? formatCleanNumber(newCashback) : newCashback.toFixed(2),
                  },
                },
              }, true);

              const latestTx = Array.isArray(data.transactions)
                ? (data.transactions[0] as TransactionData | undefined)
                : undefined;
              if (isPhysicalEarnTransaction(latestTx)) {
                triggerReviewPopupForTx(
                  latestTx?.id ||
                  `cashback-${data.customer.passSerial}-${newCashback}-${data.customer.totalVisits}`,
                  data.customer
                );
              }
            } else {
              const rawSpent = Number((oldCashback - newCashback).toFixed(2));
              const spentStr = formatCashbackBalance(rawSpent, merchant.cashbackType, currency, locale);
              const newBalStr = formatCashbackBalance(newCashback, merchant.cashbackType, currency, locale);
              showBanner({
                id: `cashback-redeemed-${Date.now()}`,
                title: isPoints
                  ? locale === "fr"
                    ? "Points utilisés ! 🎁"
                    : locale === "es"
                      ? "¡Puntos canjeados! 🎁"
                      : "تم استبدال النقاط بنجاح! 🎁"
                  : t.pass.cashbackRedeemedTitle,
                message: isPoints
                  ? locale === "fr"
                    ? `${spentStr} utilisés. Solde restant : ${newBalStr}.`
                    : locale === "es"
                      ? `${spentStr} canjeados. Saldo restante: ${newBalStr}.`
                      : `تم خصم ${spentStr}. رصيدك المتبقي: ${newBalStr}.`
                  : t.pass.cashbackRedeemedBody
                    .replace("{amount}", rawSpent.toFixed(2))
                    .replace("{currency}", currency)
                    .replace("{balance}", newCashback.toFixed(2)),
                time: t.pass.timeNow,
                icon: "cashback",
                meta: {
                  kind: "cashback_redeemed",
                  params: {
                    amount: isPoints ? formatCleanNumber(rawSpent) : rawSpent.toFixed(2),
                    currency: isPoints ? getPointsUnitLabel(locale) : currency,
                    balance: isPoints ? formatCleanNumber(newCashback) : newCashback.toFixed(2),
                  },
                },
              }, true);
            }
            prevCashbackRef.current = newCashback;

            if (Array.isArray(data.notifications) && data.notifications.length > 0) {
              lastKnownNotificationIdRef.current = data.notifications[0].id;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`walink_notif_${initialCustomer.passSerial}`, data.notifications[0].id);
                } catch {
                  // ignore
                }
              }
            }
          }

          // 4. Detect Broadcast Campaign Push
          if (
            data.latestCampaign &&
            data.latestCampaign.id !== prevCampaignIdRef.current
          ) {
            prevCampaignIdRef.current = data.latestCampaign.id;
            if (typeof window !== "undefined") {
              try {
                localStorage.setItem(`walink_campaign_${initialCustomer.passSerial}`, data.latestCampaign.id);
              } catch {
                // ignore
              }
            }
            showBanner({
              id: `promo-broadcast-${data.latestCampaign.id}`,
              title: `📣 ${data.latestCampaign.title || t.pass.promoBroadcastFallback}`,
              message: data.latestCampaign.message,
              time: t.pass.timeNow,
              icon: "reward",
              meta: {
                kind: "promo",
                params: {
                  campaignTitle: data.latestCampaign.title,
                  campaignMessage: data.latestCampaign.message,
                },
              },
            }, true);
          }

          // 5. Sync Unread Notifications Queue & Detect New Persisted Notifications
          if (Array.isArray(data.notifications)) {
            const incomingList = data.notifications as NotificationData[];
            setUnreadNotifications(
              incomingList.filter(
                (n) => !n.isRead && !locallyReadNotifIdsRef.current.has(n.id)
              )
            );
          }

          if (
            Array.isArray(data.notifications) &&
            data.notifications.length > 0
          ) {
            const latestNotif = data.notifications[0] as NotificationData;
            if (lastKnownNotificationIdRef.current === null) {
              lastKnownNotificationIdRef.current = latestNotif.id;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`walink_notif_${initialCustomer.passSerial}`, latestNotif.id);
                } catch {
                  // ignore
                }
              }
            } else if (latestNotif.id !== lastKnownNotificationIdRef.current) {
              lastKnownNotificationIdRef.current = latestNotif.id;
              if (typeof window !== "undefined") {
                try {
                  localStorage.setItem(`walink_notif_${initialCustomer.passSerial}`, latestNotif.id);
                } catch {
                  // ignore
                }
              }

              let bannerIcon: "stamp" | "reward" | "radar" | "gift" | "cashback" =
                "gift";
              let bannerKind: BannerMeta["kind"] = "promo";

              if (latestNotif.type === "STAMP") {
                bannerIcon = "stamp";
                bannerKind = "stamp_added";
              } else if (latestNotif.type === "CASHBACK") {
                bannerIcon = "cashback";
                bannerKind = "cashback_earned";
              } else if (latestNotif.type === "REWARD") {
                bannerIcon = "reward";
                bannerKind = "reward_unlocked";
              } else if (latestNotif.type === "REVIEW") {
                bannerIcon = "reward";
                bannerKind = "review";
              } else if (latestNotif.type === "RADAR") {
                bannerIcon = "radar";
                bannerKind = "radar";
              } else if (latestNotif.type === "WINBACK") {
                bannerIcon = "gift";
                bannerKind = "winback";
              } else if (latestNotif.type === "NEAR_REWARD") {
                bannerIcon = "stamp";
                bannerKind = "near_reward";
              }

              showBanner({
                id: latestNotif.id,
                title: latestNotif.title,
                message: latestNotif.body,
                time: t.pass.timeNow,
                icon: bannerIcon,
                actionUrl: latestNotif.actionUrl || undefined,
                meta: {
                  kind: bannerKind,
                  params: {
                    rewardName: merchant.rewardName,
                    merchantName: merchant.name,
                    customerName: initialCustomer.name,
                    campaignTitle: latestNotif.title,
                    campaignMessage: latestNotif.body,
                  },
                },
              }, true);
            }
          }

          // Smart Customer State Diffing (Prevent Redundant Re-renders & Infinite Effect Loops)
          const prevCust = customerRef.current;
          const hasCustomerChanged =
            data.customer.stamps !== prevCust.stamps ||
            Math.abs(Number(data.customer.cashbackBalance || 0) - Number(prevCust.cashbackBalance || 0)) >= 0.01 ||
            data.customer.rewardsRedeemed !== prevCust.rewardsRedeemed ||
            data.customer.loyaltyType !== prevCust.loyaltyType ||
            data.customer.totalVisits !== prevCust.totalVisits ||
            data.customer.isVip !== prevCust.isVip ||
            data.customer.isActivated !== prevCust.isActivated ||
            Boolean(data.customer.hasClaimedReviewReward) !== Boolean(prevCust.hasClaimedReviewReward);

          if (hasCustomerChanged) {
            customerRef.current = data.customer;
            setCustomer(data.customer);
          }

          if (data.merchant) {
            setMerchant((prev) => {
              const incoming = data.merchant as Partial<MerchantData>;
              const nextMenu = incoming.menuUrl ?? prev.menuUrl;
              const nextIg = incoming.instagramUrl ?? prev.instagramUrl;
              const nextFb = incoming.facebookUrl ?? prev.facebookUrl;
              const nextTt = incoming.tiktokUrl ?? prev.tiktokUrl;
              const nextWa = incoming.whatsappUrl ?? prev.whatsappUrl;
              const nextMaps = incoming.googleMapsUrl ?? prev.googleMapsUrl;
              const nextTerms = incoming.termsText ?? prev.termsText;
              if (
                nextMenu === prev.menuUrl &&
                nextIg === prev.instagramUrl &&
                nextFb === prev.facebookUrl &&
                nextTt === prev.tiktokUrl &&
                nextWa === prev.whatsappUrl &&
                nextMaps === prev.googleMapsUrl &&
                nextTerms === prev.termsText
              ) {
                return prev;
              }
              return {
                ...prev,
                menuUrl: nextMenu,
                instagramUrl: nextIg,
                facebookUrl: nextFb,
                tiktokUrl: nextTt,
                whatsappUrl: nextWa,
                googleMapsUrl: nextMaps,
                termsText: nextTerms,
              };
            });
          }

          if (data.transactions && Array.isArray(data.transactions) && data.transactions.length > 0) {
            const incomingLatestId = data.transactions[0].id;
            setTransactions((currentTx) => {
              if (currentTx.length === 0 || currentTx[0].id !== incomingLatestId) {
                return data.transactions;
              }
              return currentTx;
            });
          }

          if (data.latestCampaign) {
            setLatestCampaign((cur) => (cur?.id === data.latestCampaign.id ? cur : data.latestCampaign));
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name !== "AbortError") {
          console.error("Polling error:", err);
        }
      } finally {
        inFlight = false;
        scheduleNextPoll();
      }
    };

    const handleNativePushReceived = () => {
      void fetchLatestPass(true);
    };
    const handleVisibilityOrFocus = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void fetchLatestPass(true);
      } else {
        clearScheduledPoll();
      }
    };

    window.addEventListener(
      NATIVE_PUSH_RECEIVED_EVENT,
      handleNativePushReceived
    );
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    scheduleNextPoll();

    return () => {
      isMounted = false;
      clearScheduledPoll();
      controller.abort();
      window.removeEventListener(
        NATIVE_PUSH_RECEIVED_EVENT,
        handleNativePushReceived
      );
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [
    initialCustomer.passSerial,
    initialCustomer.name,
    merchant.stampsRequired,
    merchant.rewardName,
    merchant.name,
    cashbackRate,
    currency,
    showBanner,
    triggerReviewPopupForTx,
    locale,
    t,
  ]);

  // Handle Add to Apple Wallet (.pkpass)
  const handleOpenWalletModal = () => {
    setIsAppleWalletLoading(true);
    const pkpassPath = `/api/pass/${encodeURIComponent(customer.passSerial)}/pkpass?lang=${encodeURIComponent(locale)}`;
    if (isNativeApp && typeof window !== "undefined") {
      // Inside Capacitor iOS WKWebView, window.open(_blank) invokes createWebViewWith -> UIApplication.shared.open,
      // launching Safari directly so PassKit presents the native "Add to Apple Wallet" sheet without trapping the WebView.
      const absoluteUrl = new URL(pkpassPath, window.location.origin).toString();
      window.open(absoluteUrl, "_blank", "noopener,noreferrer");
    } else {
      window.location.href = pkpassPath;
    }
    setTimeout(() => setIsAppleWalletLoading(false), 2000);
  };

  // Handle Add to Google Wallet
  const handleAddToGoogleWallet = async () => {
    setIsGoogleWalletLoading(true);
    try {
      const res = await fetch(
        `/api/pass/${customer.passSerial}/google-wallet?lang=${locale}&activate=1`,
        { signal: AbortSignal.timeout(10000) }
      );
      const data = await res.json();
      if (data.ok && data.configured && data.saveUrl) {
        // Direct redirect / open Google Wallet save URL
        window.location.href = data.saveUrl;
      } else {
        // Diagnostic or fallback preview modal
        setGoogleWalletModal({
          isOpen: true,
          configured: Boolean(data.configured),
          mode: data.mode || "mock",
          saveUrl: data.saveUrl || null,
          previewPayload: data.previewPayload || null,
        });
      }
    } catch (err) {
      console.error("Error generating Google Wallet link:", err);
      alert(
        locale === "fr"
          ? "Impossible de joindre le serveur Google Wallet, veuillez réessayer."
          : locale === "es"
            ? "No se pudo conectar con Google Wallet, inténtalo más tarde."
            : "تعذر الاتصال بخادم Google Wallet، يرجى المحاولة لاحقاً"
      );
    } finally {
      setIsGoogleWalletLoading(false);
    }
  };

  // Google Maps 5-Star One-Time Review Reward Flow
  const [reviewStatus, setReviewStatus] = useState<"idle" | "verifying" | "claimed">(
    customer.hasClaimedReviewReward ? "claimed" : "idle"
  );
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const reviewStartAtRef = useRef<number>(0);
  const reviewClaimLockRef = useRef<boolean>(false);
  const reviewCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (customer.hasClaimedReviewReward) {
      setReviewStatus("claimed");
    }
  }, [customer.hasClaimedReviewReward]);

  useEffect(() => {
    return () => {
      if (reviewCleanupRef.current) {
        reviewCleanupRef.current();
        reviewCleanupRef.current = null;
      }
    };
  }, []);

  const claimGoogleReviewReward = useCallback(async () => {
    if (reviewClaimLockRef.current || customerRef.current.hasClaimedReviewReward) {
      return;
    }
    reviewClaimLockRef.current = true;
    if (reviewCleanupRef.current) {
      reviewCleanupRef.current();
      reviewCleanupRef.current = null;
    }

    try {
      const res = await fetch(`/api/pass/${encodeURIComponent(customer.passSerial)}/review-reward`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang: locale }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json();

      if (res.ok && data.customer) {
        customerRef.current = data.customer;
        setCustomer(data.customer);
        setReviewStatus("claimed");
        setReviewNotice(
          resolveLocalizedFeedbackText(data.message, locale, {
            ar: "تمت إضافة مكافأة التقييم بنجاح!",
            fr: "Votre bonus d'avis a été ajouté avec succès !",
            es: "¡Tu bono por reseña se ha añadido con éxito!",
          })
        );
        soundEngine.playRewardChime();
      } else if (data.alreadyClaimed) {
        setCustomer((prev) => ({ ...prev, hasClaimedReviewReward: true }));
        setReviewStatus("claimed");
      } else {
        setReviewStatus("idle");
        reviewClaimLockRef.current = false;
        setReviewNotice(
          data.error
            ? resolveLocalizedFeedbackText(data.error, locale, {
                ar: "تعذر تفعيل مكافأة التقييم حالياً",
                fr: "Impossible d'attribuer le bonus d'avis pour le moment.",
                es: "No se pudo otorgar el bono por reseña en este momento.",
              })
            : null
        );
      }
    } catch (err) {
      console.error("Failed to claim Google Maps review reward:", err);
      setReviewStatus("idle");
      reviewClaimLockRef.current = false;
    }
  }, [customer.passSerial, locale]);

  const handleStartGoogleReview = () => {
    if (customer.hasClaimedReviewReward || reviewStatus === "verifying") return;

    const mapsUrl = merchant.googleMapsUrl || "https://maps.google.com";
    window.open(mapsUrl, "_blank", "noopener,noreferrer");

    if (reviewCleanupRef.current) {
      reviewCleanupRef.current();
    }

    reviewStartAtRef.current = Date.now();
    reviewClaimLockRef.current = false;
    setReviewStatus("verifying");
    setReviewNotice(null);

    const onVisibilityChange = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        Date.now() - reviewStartAtRef.current >= 5000
      ) {
        void claimGoogleReviewReward();
      }
    };

    const fallbackTimer = window.setTimeout(() => {
      void claimGoogleReviewReward();
    }, 8000);

    document.addEventListener("visibilitychange", onVisibilityChange);
    reviewCleanupRef.current = () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearTimeout(fallbackTimer);
    };
  };

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="font-apple-wallet w-full max-w-[430px] mx-auto min-h-screen bg-[#EFEAE4] flex flex-col justify-between px-4 sm:px-5 text-[#161514] selection:bg-[#F85B04] selection:text-white relative border-x border-[#161514]/10"
      style={{
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)",
        paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 112px)",
        backgroundImage:
          "radial-gradient(circle at 50% 0%, rgba(0, 128, 105, 0.04) 0%, transparent 60%), radial-gradient(rgba(17, 27, 33, 0.04) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 24px 24px",
      }}
    >
      {/* iOS Floating Notification Banner Stack (Safe-area aware for all iPhone models) */}
      {activeBanner && (() => {
        const resolved = resolveBannerContent(
          activeBanner,
          locale,
          t,
          merchant,
          customer
        );
        return (
          <div
            className="fixed left-0 right-0 z-50 px-4 max-w-[430px] mx-auto animate-in slide-in-from-top-4 duration-300"
            style={{ top: "calc(env(safe-area-inset-top, 0px) + 10px)" }}
          >
            <div className="p-3.5 rounded-3xl border border-[#161514]/10 shadow-xl flex items-start gap-3 bg-white/95 backdrop-blur-md">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#F9742A] to-[#F85B04] text-white flex items-center justify-center flex-shrink-0 shadow-md">
                {activeBanner.icon === "reward" ? (
                  <Gift className="w-5 h-5 animate-spin" />
                ) : activeBanner.icon === "cashback" ? (
                  <Coins className="w-5 h-5 animate-bounce" />
                ) : activeBanner.icon === "radar" ? (
                  <MapPin className="w-5 h-5 animate-pulse" />
                ) : (
                  <Sparkles className="w-5 h-5" />
                )}
              </div>

              <div className={`flex-1 min-w-0 ${isRTL ? "text-right" : "text-left"}`}>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-[#161514] truncate">
                    {resolved.title}
                  </span>
                  <span className="text-[10px] text-[#161514]/65 font-mono">
                    {resolved.time}
                  </span>
                </div>
                <p className="text-[11px] text-[#161514]/65 mt-0.5 leading-relaxed">
                  {resolved.message}
                </p>
                {(() => {
                  const safeBannerUrl = sanitizeHttpUrl(activeBanner.actionUrl);
                  if (!safeBannerUrl) return null;
                  return (
                    <div className="mt-2">
                      <a
                        href={safeBannerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-400 text-slate-950 font-bold text-[11px] hover:bg-amber-300 transition-colors shadow-sm"
                      >
                        <span>{resolved.actionText}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  );
                })()}
              </div>

              <button
                type="button"
                onClick={() => setActiveBanner(null)}
                className="text-[#161514]/65 hover:text-[#161514] p-1"
                aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Container */}
      <div className="space-y-3.5 pt-1">
        {/* Top Header: Merchant Icon, Store/Customer Name, Expandable Language Toggle & Notifications Bell */}
        <CustomerLocaleHeaderShell
          locale={locale}
          onChange={changeLocale}
          leading={
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-2xl flex items-center justify-center text-white shadow-sm border border-black/10 shrink-0"
                style={{ backgroundColor: merchant.primaryColor || "#008069" }}
              >
                <MerchantIconComponent className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="font-bold text-sm text-[#161514] truncate">{merchant.name}</h1>
                <span className="text-[11px] text-[#DA5004] font-semibold block truncate">
                  {locale === "fr"
                    ? `Bonjour ${customer.name}`
                    : locale === "es"
                      ? `Hola ${customer.name}`
                      : `${merchant.customerPrefix} ${customer.name}`}{" "}
                  👋
                </span>
              </div>
            </div>
          }
          trailing={
            <button
              type="button"
              onClick={handleOpenNotificationsModal}
              aria-label={
                locale === "fr"
                  ? `Notifications non lues (${unreadNotifications.length})`
                  : locale === "es"
                    ? `Notificaciones sin leer (${unreadNotifications.length})`
                    : `الإشعارات غير المقروءة (${unreadNotifications.length})`
              }
              className="relative min-h-[44px] min-w-[44px] rounded-full bg-white hover:bg-[#FAF7F2] border border-[#161514]/12 text-[#161514] flex items-center justify-center shadow-sm transition-colors active:scale-95 cursor-pointer shrink-0 touch-manipulation"
            >
              <Bell className="w-5 h-5" aria-hidden="true" />
              {unreadNotifications.length > 0 && (
                <span className="absolute -top-1 -end-1 min-w-[20px] h-5 px-1 rounded-full bg-[#F85B04] text-white text-[10px] font-extrabold tabular-nums flex items-center justify-center shadow-sm border-2 border-[#EFEAE4]">
                  {unreadNotifications.length > 99 ? "99+" : unreadNotifications.length}
                </span>
              )}
            </button>
          }
        />

        {appNavTab === "card" ? (
          <>
        {/* Multi-Store Card Switcher & Primary Pin Bar */}
        {walletContext && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
              {walletContext.cards.map((entry) => {
                const isSelected = entry.customer.passSerial === customer.passSerial;
                const isDefault =
                  entry.customer.passSerial === walletContext.defaultPassSerial;
                return (
                  <button
                    key={entry.customer.passSerial}
                    ref={isSelected ? activeCardChipRef : undefined}
                    type="button"
                    onClick={() =>
                      handleSelectCardWithFeedback(entry.customer.passSerial)
                    }
                    className={`shrink-0 min-h-[38px] px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer touch-manipulation ${isSelected
                      ? "bg-[#161514] text-white border-[#161514] shadow-sm"
                      : "bg-white text-[#161514] border-[#161514]/10 hover:bg-[#EFEAE4]"
                      }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: entry.merchant.primaryColor || "#F85B04",
                      }}
                    />
                    <span className="max-w-[130px] truncate">
                      {entry.merchant.name}
                    </span>
                    {isDefault && (
                      <Pin
                        className={`w-3 h-3 shrink-0 ${isSelected ? "text-[#F85B04]" : "text-[#DA5004]"
                          }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setIsQrScannerOpen(true)}
                className="shrink-0 min-h-[38px] px-3 py-1.5 rounded-full bg-[#F85B04]/10 hover:bg-[#F85B04]/20 border border-[#F85B04]/25 text-[#DA5004] text-xs font-extrabold flex items-center gap-1 cursor-pointer transition-colors touch-manipulation"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {locale === "fr"
                    ? "Ajouter"
                    : locale === "es"
                      ? "Añadir"
                      : "إضافة متجر"}
                </span>
              </button>
            </div>

            {walletContext.cards.length > 1 && (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  disabled={
                    walletContext.pinningDefault ||
                    customer.passSerial === walletContext.defaultPassSerial
                  }
                  onClick={() => walletContext.onPinDefault(customer.passSerial)}
                  className={`min-h-[34px] px-3 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 border transition-colors ${customer.passSerial === walletContext.defaultPassSerial
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default"
                    : "bg-white hover:bg-[#EFEAE4] text-[#161514]/75 border-[#161514]/10 cursor-pointer"
                    }`}
                >
                  <Pin className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {customer.passSerial === walletContext.defaultPassSerial
                      ? locale === "fr"
                        ? "Carte principale"
                        : locale === "es"
                          ? "Tarjeta principal"
                          : "البطاقة الرئيسية عند الفتح"
                      : locale === "fr"
                        ? "Définir comme principale"
                        : locale === "es"
                          ? "Fijar como principal"
                          : "تعيين كبطاقة رئيسية"}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {customer.isActivated === false && (
          <div
            className={`p-3.5 rounded-2xl bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] text-xs font-semibold flex items-start gap-2.5 shadow-sm ${isRTL ? "text-right" : "text-left"
              }`}
          >
            <Gift className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {locale === "fr"
                ? isCashback
                  ? "Carte en attente d'activation — présentez-la au caissier lors de votre première visite pour l'activer et débloquer votre bonus."
                  : "Carte en attente d'activation — présentez-la au caissier ou scannez le QR du commerce pour recevoir votre premier tampon."
                : locale === "es"
                  ? isCashback
                    ? "Tarjeta pendiente de activación — muéstrala en caja en tu primera visita para activarla y desbloquear tu bono."
                    : "Tarjeta pendiente de activación — muéstrala en caja o escanea el QR del comercio para recibir tu primer sello."
                  : isCashback
                    ? "البطاقة بانتظار التفعيل — قدّمها للكاشير عند أول زيارة لتفعيلها واستلام مكافأة الترحيب."
                    : "البطاقة بانتظار التفعيل — قدّمها للكاشير أو امسح QR المتجر عند أول زيارة للحصول على أول طابع."}
            </p>
          </div>
        )}

        {/* The Live Interactive Wallet Pass (Swipe Left/Right when multiple cards exist) */}
        <div
          className="relative touch-pan-y overflow-hidden rounded-3xl"
          onTouchStart={hasMultipleCards ? handleCardTouchStart : undefined}
          onTouchMove={hasMultipleCards ? handleCardTouchMove : undefined}
          onTouchEnd={hasMultipleCards ? handleCardTouchEnd : undefined}
          onTouchCancel={hasMultipleCards ? handleCardTouchCancel : undefined}
        >
          <div
            className={
              isSwipingCard
                ? "will-change-transform"
                : "transition-transform duration-200 ease-out motion-reduce:transition-none"
            }
            style={{
              transform:
                swipeOffsetX !== 0
                  ? `translate3d(${swipeOffsetX}px, 0, 0)`
                  : undefined,
            }}
          >
            <WalletPassPreview
              name={merchant.name}
              niche={merchant.niche}
              logoIcon={merchant.logoIcon}
              primaryColor={merchant.primaryColor}
              bgGradient={merchant.bgGradient}
              loyaltyType={customer.loyaltyType || "STAMPS"}
              stamps={customer.stamps}
              stampsRequired={merchant.stampsRequired}
              rewardName={merchant.rewardName}
              cashbackType={merchant.cashbackType}
              cashbackRate={cashbackRate}
              cashbackBalance={customer.cashbackBalance || 0}
              totalCashbackEarned={customer.totalCashbackEarned || 0}
              minCashbackRedeem={merchant.minCashbackRedeem}
              pointsConversionPoints={merchant.pointsConversionPoints}
              pointsConversionAmount={merchant.pointsConversionAmount}
              currency={currency}
              memberCode={customer.memberCode}
              qrValue={`WALINK:${customer.passSerial}:${timeToken}`}
              isVip={Boolean(customer.isVip || (customer.totalVisits >= (merchant.vipVisitsThreshold || 10)))}
              totalVisits={customer.totalVisits}
              vipVisitsThreshold={merchant.vipVisitsThreshold || 10}
              vipCashbackBonus={merchant.vipCashbackBonus || 5}
              compact={false}
              locale={locale}
            />
          </div>
        </div>

        {/* Multi-Card Swipe Dots & Subtle Hint */}
        {hasMultipleCards && (
          <div className="flex flex-col items-center gap-0.5 -mt-1">
            <div
              role="tablist"
              aria-label={
                locale === "fr"
                  ? "Cartes disponibles"
                  : locale === "es"
                    ? "Tarjetas disponibles"
                    : "التبديل بين البطاقات"
              }
              className="flex items-center justify-center flex-wrap"
            >
              {multiCards.map((entry, idx) => {
                const isSelected = entry.customer.passSerial === customer.passSerial;
                return (
                  <button
                    key={entry.customer.passSerial}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={
                      locale === "fr"
                        ? `${entry.merchant.name} (${idx + 1}/${multiCards.length})`
                        : locale === "es"
                          ? `${entry.merchant.name} (${idx + 1}/${multiCards.length})`
                          : `${entry.merchant.name} (${idx + 1} من ${multiCards.length})`
                    }
                    onClick={() => handleSelectCardWithFeedback(entry.customer.passSerial)}
                    className="min-h-[44px] min-w-[32px] px-1.5 flex items-center justify-center cursor-pointer touch-manipulation"
                  >
                    <span
                      className={`h-2 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none ${
                        isSelected
                          ? "w-5 bg-[#F85B04]"
                          : "w-2 bg-[#161514]/25"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <span className="text-[10px] font-semibold text-[#161514]/55 -mt-2">
              {locale === "fr"
                ? "Glissez à gauche ou à droite pour changer de carte"
                : locale === "es"
                  ? "Desliza a izquierda o derecha para cambiar de tarjeta"
                  : "اسحب يميناً أو يساراً للتبديل بين البطاقات"}
            </span>
          </div>
        )}

        {/* Official Full-Width Wallet Action Buttons (Platform-Aware Apple Wallet + Google Wallet + Home Screen) */}
        {(() => {
          const showAppleWalletButton = isNativeApp
            ? nativePlatform === "ios"
            : !isAndroid;
          const showGoogleWalletButton = isNativeApp
            ? nativePlatform === "android"
            : !isIos;

          return (
            <div className="space-y-3 pt-1">
              {/* Apple Wallet Official Full-Width Button */}
              {showAppleWalletButton && (
                <button
                  type="button"
                  disabled={isAppleWalletLoading}
                  onClick={handleOpenWalletModal}
                  className="w-full h-[58px] rounded-2xl bg-black hover:bg-neutral-900 text-white flex items-center justify-center gap-3.5 border border-white/20 shadow-md transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  dir="ltr"
                >
                  {isAppleWalletLoading ? (
                    <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  ) : (
                    <OfficialAppleWalletIcon className="w-10 h-8 flex-shrink-0" />
                  )}
                  <div className="flex flex-col text-left leading-tight text-white select-none">
                    <span className="text-[11px] font-normal tracking-tight text-neutral-300">
                      {locale === "ar" ? "إضافة إلى" : locale === "fr" ? "Ajouter à" : locale === "es" ? "Añadir a" : "Add to"}
                    </span>
                    <span className="text-[17px] font-bold tracking-tight text-white -mt-0.5">
                      Apple Wallet
                    </span>
                  </div>
                </button>
              )}

              {/* Google Wallet Official Full-Width Pill Button */}
              {showGoogleWalletButton && (
                <button
                  type="button"
                  disabled={isGoogleWalletLoading}
                  onClick={handleAddToGoogleWallet}
                  className="w-full h-[58px] rounded-full bg-black hover:bg-neutral-900 text-white flex items-center justify-center gap-3.5 border border-white/20 shadow-md transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  dir="ltr"
                >
                  {isGoogleWalletLoading ? (
                    <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  ) : (
                    <OfficialGoogleWalletIcon className="w-10 h-8 flex-shrink-0" />
                  )}
                  <div className="flex flex-col text-left leading-tight text-white select-none">
                    <span className="text-[11px] font-normal tracking-tight text-neutral-300">
                      {locale === "ar" ? "إضافة إلى" : locale === "fr" ? "Ajouter à" : locale === "es" ? "Añadir a" : "Add to"}
                    </span>
                    <span className="text-[17px] font-bold tracking-tight text-white -mt-0.5">
                      Google Wallet
                    </span>
                  </div>
                </button>
              )}

          {/* Direct Home Screen Installation Button (Web/Browser only; hidden in native App Store/Play builds) */}
          {!isNativeApp && (
            <>
              <button
                type="button"
                onClick={handleInstallHomeScreen}
                aria-label={
                  locale === "fr"
                    ? "Ajouter à l'écran d'accueil sans Wallet"
                    : locale === "es"
                      ? "Añadir a la pantalla de inicio sin Wallet"
                      : "إضافة البطاقة إلى الشاشة الرئيسية بدون Wallet"
                }
                className="w-full min-h-[58px] px-4 py-2 rounded-2xl bg-[#161514] hover:bg-[#2A2826] hover:opacity-95 text-white flex items-center justify-center gap-3.5 border border-[#F85B04]/30 shadow-md transition-all active:scale-[0.98] cursor-pointer"
              >
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0 border border-white/20">
                  <Smartphone className="w-5 h-5 text-emerald-100" />
                </div>
                <div className="flex flex-col text-start leading-tight select-none">
                  <span className="text-[11px] font-normal tracking-tight text-emerald-100">
                    {locale === "ar"
                      ? "تثبيت البطاقة كتطبيق بدون Wallet"
                      : locale === "fr"
                        ? "Installer l'application sans Wallet"
                        : "Instalar aplicación sin Wallet"}
                  </span>
                  <span className="text-[15px] font-bold tracking-tight text-white -mt-0.5">
                    {isInstalled
                      ? locale === "ar"
                        ? "✅ البطاقة مثبتة في شاشتك الرئيسية"
                        : locale === "fr"
                          ? "✅ Carte installée sur l'écran d'accueil"
                          : "✅ Tarjeta instalada en inicio"
                      : locale === "ar"
                        ? "📲 إضافة إلى الشاشة الرئيسية"
                        : locale === "fr"
                          ? "📲 Ajouter à l'écran d'accueil"
                          : "📲 Añadir a la pantalla de inicio"}
                  </span>
                </div>
              </button>

              {/* Dual-Choice Reassurance Note */}
              <p className="text-[11px] text-[#161514]/65 bg-[#EFEAE4] border border-[#161514]/10 rounded-2xl px-3.5 py-2.5 leading-relaxed text-center">
                {locale === "fr"
                  ? "✨ Choisissez votre mode préféré : ajoutez la carte à Apple / Google Wallet, à l'écran d'accueil, ou aux deux ensemble — vos tampons et alertes restent synchronisés."
                  : locale === "es"
                    ? "✨ Elige tu forma favorita: añade la tarjeta a Apple / Google Wallet, a la pantalla de inicio o a ambos a la vez — tu saldo y alertas se sincronizan automáticamente."
                    : "✨ اختر الطريقة التي تناسبك: أضف البطاقة إلى Apple / Google Wallet، أو إلى الشاشة الرئيسية، أو إليهما معاً — رصيدك وإشعاراتك يتزامنان تلقائياً."}
              </p>
            </>
          )}
            </div>
          );
        })()}

        {/* Viral Customer Referral Card */}
        <div className={`p-4 rounded-2xl bg-white border border-[#161514]/10 space-y-3 shadow-sm ${isRTL ? "text-right" : "text-left"}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[#DA5004] font-bold text-xs">
              <Gift className="w-4 h-4 text-[#DA5004]" />
              <span>{t.walletEnterprise.referral.title}</span>
            </div>
            <span className="text-[10px] font-semibold text-[#DA5004] bg-[#F85B04]/10 px-2.5 py-0.5 rounded-full border border-[#F85B04]/25">
              {t.walletEnterprise.referral.friendsJoined}: {customer.referralsCount || 0}
            </span>
          </div>
          <p className="text-xs text-[#161514]/65 leading-relaxed">
            {isCashback
              ? t.walletEnterprise.referral.cashbackDesc
                .replace("{bonus}", String(merchant.referralBonus || 10))
                .replace(
                  "{currency}",
                  normalizeCashbackType(merchant.cashbackType) === "POINTS"
                    ? getPointsUnitLabel(locale)
                    : currency
                )
              : t.walletEnterprise.referral.stampsDesc}
          </p>
          {walletContext?.identity?.referralCode && (
            <p className="text-[11px] font-semibold text-[#DA5004] bg-[#F85B04]/10 rounded-xl px-3 py-2 leading-relaxed">
              {locale === "fr"
                ? "Lien universel : valable dans toutes vos enseignes ! Si votre ami visite n'importe lequel de vos magasins, vous recevez la récompense du magasin."
                : locale === "es"
                  ? "Enlace universal: ¡válido en todas tus tiendas! Si tu amigo visita cualquiera de ellas, recibes la recompensa correspondiente."
                  : "رابط دعوة شامل لجميع متاجرك: عند تسجيل صديقك وزيارته لأي متجر لديك بطاقة فيه، ستصلك المكافأة الخاصة بذلك المتجر تلقائياً."}
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            {(() => {
              const universalCode = walletContext?.identity?.referralCode;
              const referralShareUrl = universalCode
                ? getInviteUrl(universalCode)
                : getJoinUrl(merchant.slug, customer.memberCode);
              const whatsappShareMsg = universalCode
                ? locale === "fr"
                  ? `Rejoins mon portefeuille fidélité Walink et profite d'offres dans tous les magasins partenaires ! ${referralShareUrl}`
                  : locale === "es"
                    ? `¡Únete a mi cartera de fidelidad Walink y disfruta de ventajas en todas las tiendas asociadas! ${referralShareUrl}`
                    : `تفضل بإنشاء محفظة بطاقات الوفاء الخاصة بك والاستفادة من الهدايا في كل المتاجر المشتركة! سجل من هنا: ${referralShareUrl}`
                : locale === "fr"
                  ? `${merchant.name} : Rejoins ma carte fidélité gratuite et reçois un cadeau de bienvenue ! ${referralShareUrl}`
                  : locale === "es"
                    ? `${merchant.name}: ¡Obtén tu tarjeta digital gratis y llévate un regalo de bienvenida! ${referralShareUrl}`
                    : `${merchant.name}: تفضل بطاقة ولاء رقمية مجانية واحصل على هدية ترحيبية فورية! سجل عبر هذا الرابط: ${referralShareUrl}`;

              return (
                <>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(whatsappShareMsg)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#00A884] to-[#008069] hover:from-[#008069] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-[#008069]/20 transition"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t.walletEnterprise.referral.inviteFriend}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== "undefined") {
                        void navigator.clipboard.writeText(referralShareUrl);
                        setCopiedRef(true);
                        setTimeout(() => setCopiedRef(false), 2000);
                      }
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] font-semibold text-xs flex items-center gap-1.5 transition border border-[#161514]/15"
                  >
                    {copiedRef ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-[#DA5004]">
                          {t.walletEnterprise.referral.linkCopied}
                        </span>
                      </>
                    ) : (
                      <>
                        <Code className="w-3.5 h-3.5 text-[#161514]/65" />
                        <span>{t.walletEnterprise.referral.copyLink}</span>
                      </>
                    )}
                  </button>
                </>
              );
            })()}
          </div>
        </div>

        {/* Back-of-Pass Smart Interactive Tiles */}
        {(() => {
          const safeMenuUrl = isRealExternalUrl(merchant.menuUrl)
            ? sanitizeSafeExternalHref(merchant.menuUrl)
            : null;
          const safeWhatsappUrl = sanitizeSafeExternalHref(merchant.whatsappUrl);
          const safeInstagramUrl = isRealExternalUrl(merchant.instagramUrl)
            ? sanitizeSafeExternalHref(merchant.instagramUrl)
            : null;
          const safeFacebookUrl = isRealExternalUrl(merchant.facebookUrl)
            ? sanitizeSafeExternalHref(merchant.facebookUrl)
            : null;
          const safeTiktokUrl = isRealExternalUrl(merchant.tiktokUrl)
            ? sanitizeSafeExternalHref(merchant.tiktokUrl)
            : null;
          const safeMapsUrl =
            sanitizeSafeExternalHref(merchant.googleMapsUrl) ||
            (merchant.latitude && merchant.longitude
              ? `https://maps.google.com/?q=${merchant.latitude},${merchant.longitude}`
              : null);
          const hasTerms = Boolean(merchant.termsText?.trim());

          const hasAnyInfoOrLink = Boolean(
            safeMenuUrl ||
              safeWhatsappUrl ||
              safeInstagramUrl ||
              safeFacebookUrl ||
              safeTiktokUrl ||
              safeMapsUrl ||
              hasTerms
          );

          if (!hasAnyInfoOrLink) {
            return null;
          }

          return (
            <div
              className={`p-4 rounded-2xl bg-white border border-[#161514]/10 space-y-3 shadow-sm ${
                isRTL ? "text-right" : "text-left"
              }`}
            >
              <div className="flex items-center gap-2 text-[#161514] font-bold text-xs">
                <Compass className="w-4 h-4 text-[#DA5004]" />
                <span>{t.walletEnterprise.backPass.flipPass}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {safeWhatsappUrl && (
                  <a
                    href={safeWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#25D366]/10 hover:bg-[#25D366]/15 border border-[#25D366]/30 flex items-center gap-2 transition text-[#116E5E] font-semibold"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="w-4 h-4 shrink-0 fill-current text-[#128C7E]"
                    >
                      <path d="M12.04 2C6.51 2 2 6.51 2 12.04c0 1.77.46 3.5 1.34 5.02L2 22l5.08-1.33a9.98 9.98 0 0 0 4.96 1.31h.01c5.53 0 10.04-4.51 10.04-10.04C22.09 6.51 17.57 2 12.04 2Zm5.84 14.23c-.25.7-1.45 1.34-2.01 1.41-.51.06-1.15.09-1.85-.14-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.9-4.29-5.05-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.29.59-.37.79-.37.2 0 .39.01.56.01.18 0 .42-.07.66.5.25.59.84 2.05.91 2.2.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.29.77 1.27 1.65 2.06 1.13 1.01 2.09 1.32 2.38 1.47.3.15.47.12.64-.07.18-.2.74-.86.94-1.16.2-.29.39-.25.67-.15.27.1 1.74.82 2.04.97.3.15.49.22.56.34.07.12.07.7-.18 1.4Z" />
                    </svg>
                    <span className="truncate">{t.walletEnterprise.backPass.whatsapp}</span>
                    <ExternalLink className="w-3 h-3 opacity-65 ms-auto shrink-0" />
                  </a>
                )}
                {safeInstagramUrl && (
                  <a
                    href={safeInstagramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 flex items-center gap-2 transition text-[#161514] font-semibold"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="w-4 h-4 shrink-0 text-[#E1306C]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
                      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
                    </svg>
                    <span className="truncate">{t.walletEnterprise.backPass.instagram}</span>
                    <ExternalLink className="w-3 h-3 text-[#161514]/65 ms-auto shrink-0" />
                  </a>
                )}
                {safeFacebookUrl && (
                  <a
                    href={safeFacebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 flex items-center gap-2 transition text-[#161514] font-semibold"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="w-4 h-4 shrink-0 fill-current text-[#1877F2]"
                    >
                      <path d="M13.5 22v-8h2.7l.4-3.1h-3.1V8.9c0-.9.3-1.5 1.6-1.5h1.7V4.6c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.3H7.7V14h2.7v8h3.1Z" />
                    </svg>
                    <span className="truncate">{t.walletEnterprise.backPass.facebook}</span>
                    <ExternalLink className="w-3 h-3 text-[#161514]/65 ms-auto shrink-0" />
                  </a>
                )}
                {safeTiktokUrl && (
                  <a
                    href={safeTiktokUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 flex items-center gap-2 transition text-[#161514] font-semibold"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="w-4 h-4 shrink-0 fill-current text-[#161514]"
                    >
                      <path d="M16.6 5.82s.51.5 0 0A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6 0-1.72 1.66-3.01 3.37-2.48V9.66c-3.45-.46-6.47 2.22-6.47 5.64 0 3.33 2.76 5.7 5.69 5.7 3.14 0 5.69-2.55 5.69-5.7V9.01a7.35 7.35 0 0 0 4.3 1.38V7.3s-1.88.09-3.24-1.48Z" />
                    </svg>
                    <span className="truncate">{t.walletEnterprise.backPass.tiktok}</span>
                    <ExternalLink className="w-3 h-3 text-[#161514]/65 ms-auto shrink-0" />
                  </a>
                )}
                {safeMenuUrl && (
                  <a
                    href={safeMenuUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 flex items-center gap-2 transition text-[#161514] font-semibold"
                  >
                    <Globe className="w-4 h-4 text-[#F85B04] shrink-0" />
                    <span className="truncate">{t.walletEnterprise.backPass.menu}</span>
                    <ExternalLink className="w-3 h-3 text-[#161514]/65 ms-auto shrink-0" />
                  </a>
                )}
                {safeMapsUrl && (
                  <a
                    href={safeMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] p-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 flex items-center gap-2 transition text-[#161514] font-semibold"
                  >
                    <MapPin className="w-4 h-4 text-[#F85B04] shrink-0" />
                    <span className="truncate">{t.walletEnterprise.backPass.directions}</span>
                    <ExternalLink className="w-3 h-3 text-[#161514]/65 ms-auto shrink-0" />
                  </a>
                )}
              </div>
              {hasTerms && (
                <div className="pt-2 text-[11px] text-[#161514]/65 leading-relaxed border-t border-[#161514]/10">
                  <span className="font-semibold text-[#161514] block mb-0.5">
                    {t.walletEnterprise.backPass.terms}:
                  </span>
                  {resolveLocalizedFeedbackText(merchant.termsText, locale, {
                    ar: merchant.termsText || "",
                    fr: "Conditions générales disponibles directement en boutique.",
                    es: "Términos y condiciones disponibles directamente en tienda.",
                  })}
                </div>
              )}
            </div>
          );
        })()}
          </>
        ) : (
          /* Dedicated Full Activity Page View (Smooth Tab Page) */
          <section
            id="pass-activity-section"
            aria-label={t.pass.activityDrawerTitle}
            className="space-y-3.5 animate-in fade-in duration-200 motion-reduce:animate-none"
          >
            {/* Top Activity Bar: Back to Card + Transaction Count */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSwitchNavTab("card")}
                className="min-h-[44px] px-3.5 rounded-full bg-white hover:bg-[#FAF7F2] border border-[#161514]/12 text-[#161514] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition-colors active:scale-95 cursor-pointer touch-manipulation"
              >
                {isRTL ? (
                  <ChevronRight className="w-4 h-4 text-[#F85B04] shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="w-4 h-4 text-[#F85B04] shrink-0" aria-hidden="true" />
                )}
                <span>
                  {locale === "fr"
                    ? "Retour à la carte"
                    : locale === "es"
                      ? "Volver a la tarjeta"
                      : "العودة للبطاقة"}
                </span>
              </button>

              <span className="px-3 py-1.5 rounded-full bg-white border border-[#161514]/10 text-[11px] font-bold font-mono tabular-nums text-[#161514]/75 shadow-sm">
                {customer.totalVisits} {t.pass.totalVisits}
              </span>
            </div>

            {/* Quick Store Selector on Activity Page when Multiple Cards Exist */}
            {hasMultipleCards && walletContext && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {walletContext.cards.map((entry) => {
                  const isSelected = entry.customer.passSerial === customer.passSerial;
                  return (
                    <button
                      key={entry.customer.passSerial}
                      ref={isSelected ? activeActivityChipRef : undefined}
                      type="button"
                      onClick={() =>
                        handleSelectCardWithFeedback(entry.customer.passSerial)
                      }
                      className={`shrink-0 min-h-[38px] px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer touch-manipulation ${
                        isSelected
                          ? "bg-[#161514] text-white border-[#161514] shadow-sm"
                          : "bg-white text-[#161514] border-[#161514]/10 hover:bg-[#EFEAE4]"
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: entry.merchant.primaryColor || "#F85B04",
                        }}
                      />
                      <span className="max-w-[130px] truncate">
                        {entry.merchant.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Activity Summary & Full Operations Card */}
            <div
              className={`p-5 rounded-3xl bg-white border border-[#161514]/10 space-y-4 shadow-sm ${
                isRTL ? "text-right" : "text-left"
              }`}
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-[#161514]/10">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#F85B04] shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold text-[#161514]">
                    {t.pass.activityDrawerTitle}
                  </h2>
                </div>
                <span className="text-[11px] font-bold font-mono tabular-nums text-[#161514]/65">
                  {transactions.length}{" "}
                  {locale === "fr"
                    ? "op."
                    : locale === "es"
                      ? "mov."
                      : "عملية"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {isCashback ? (
                  <>
                    <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-1">
                      <span className="text-[11px] text-[#161514]/65 block">
                        {t.pass.balanceAvailable}:
                      </span>
                      <span className="font-mono font-extrabold text-sm text-[#DA5004] tabular-nums block">
                        {formatCashbackBalance(
                          Number(customer.cashbackBalance || 0),
                          merchant.cashbackType,
                          currency,
                          locale
                        )}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-1">
                      <span className="text-[11px] text-[#161514]/65 block">
                        {normalizeCashbackType(merchant.cashbackType) === "POINTS"
                          ? locale === "fr"
                            ? "Total points gagnés :"
                            : locale === "es"
                              ? "Total puntos ganados:"
                              : "إجمالي النقاط المكتسبة:"
                          : t.pass.totalEarned}
                      </span>
                      <span className="font-mono font-extrabold text-sm text-[#DA5004] tabular-nums block">
                        {formatCashbackBalance(
                          Number(customer.totalCashbackEarned || 0),
                          merchant.cashbackType,
                          currency,
                          locale
                        )}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-1">
                      <span className="text-[11px] text-[#161514]/65 block">
                        {t.pass.lastVisitLabel}:
                      </span>
                      <span className="font-bold text-[#161514] block">
                        {formatTimeAgo(customer.lastVisitAt, locale)}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-1">
                      <span className="text-[11px] text-[#161514]/65 block">
                        {locale === "fr"
                          ? "Récompenses obtenues :"
                          : locale === "es"
                            ? "Recompensas canjeadas:"
                            : "المكافآت المستفاد منها:"}
                      </span>
                      <span className="font-mono font-extrabold text-sm text-amber-600 tabular-nums block">
                        {customer.rewardsRedeemed}{" "}
                        {locale === "fr"
                          ? "récompense(s)"
                          : locale === "es"
                            ? "recompensa(s)"
                            : "مكافأة"}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Activity Filter Tabs */}
              {transactions.length > 0 && (
                <div
                  role="group"
                  aria-label={
                    locale === "fr"
                      ? "Filtrer les opérations"
                      : locale === "es"
                        ? "Filtrar movimientos"
                        : "تصفية العمليات"
                  }
                  className="grid grid-cols-3 gap-1 rounded-2xl bg-[#EFEAE4] p-1 border border-[#161514]/10"
                >
                  {(
                    [
                      {
                        key: "all",
                        label:
                          locale === "fr"
                            ? "Tout"
                            : locale === "es"
                              ? "Todo"
                              : "الكل",
                      },
                      {
                        key: "earned",
                        label:
                          locale === "fr"
                            ? "Gagnés"
                            : locale === "es"
                              ? "Ganados"
                              : "مكتسبة",
                      },
                      {
                        key: "redeemed",
                        label:
                          locale === "fr"
                            ? "Utilisés"
                            : locale === "es"
                              ? "Canjeados"
                              : "مستبدلة",
                      },
                    ] as const
                  ).map((tab) => {
                    const active = activityFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActivityFilter(tab.key)}
                        className={`min-h-[44px] rounded-xl text-xs font-extrabold transition-colors cursor-pointer touch-manipulation ${
                          active
                            ? "bg-white text-[#161514] shadow-sm"
                            : "text-[#161514]/65 hover:text-[#161514]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Filtered Transactions List */}
              {(() => {
                const filteredTransactions = transactions.filter((tx) => {
                  if (activityFilter === "all") return true;
                  const isRedeemed =
                    tx.type === "REWARD_REDEEMED" ||
                    tx.type === "CASHBACK_REDEEMED" ||
                    tx.stampsDelta < 0 ||
                    (tx.cashbackDelta ?? 0) < 0;
                  return activityFilter === "redeemed" ? isRedeemed : !isRedeemed;
                });

                if (filteredTransactions.length === 0) {
                  return (
                    <div className="py-8 px-4 rounded-2xl bg-[#EFEAE4]/60 border border-[#161514]/8 text-center space-y-2">
                      <History
                        className="w-7 h-7 text-[#161514]/35 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="text-xs font-bold text-[#161514]/70">
                        {locale === "fr"
                          ? "Aucune opération dans cette catégorie"
                          : locale === "es"
                            ? "No hay movimientos en esta categoría"
                            : "لا توجد عمليات مسجلة هنا حالياً"}
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-2.5">
                    {filteredTransactions.map((tx) => {
                      const isPtsMode =
                        normalizeCashbackType(merchant.cashbackType) === "POINTS";
                      const txTitle = (() => {
                        if (locale === "ar") return tx.note || tx.type;
                        if (tx.type === "CARD_CREATED") {
                          if (!tx.cashbackDelta && !tx.stampsDelta) {
                            return locale === "fr"
                              ? "Carte créée (en attente d'activation)"
                              : "Tarjeta creada (pendiente de activación)";
                          }
                          return tx.cashbackDelta
                            ? locale === "fr"
                              ? "Activation de carte + bonus de bienvenue"
                              : "Activación de tarjeta + bono de bienvenida"
                            : locale === "fr"
                              ? "Activation de carte + 1er tampon offert 🎁"
                              : "Activación de tarjeta + 1er sello de regalo 🎁";
                        }
                        if (tx.type === "STAMP_ADDED") {
                          return locale === "fr"
                            ? "Tampon fidélité ajouté"
                            : "Sello de fidelidad añadido";
                        }
                        if (tx.type === "STAMP_ADJUSTED") {
                          return tx.stampsDelta < 0
                            ? locale === "fr"
                              ? "Ajustement de tampon"
                              : "Ajuste de sello"
                            : locale === "fr"
                              ? "Tampons ajoutés"
                              : "Sellos añadidos";
                        }
                        if (tx.type === "REWARD_REDEEMED") {
                          return locale === "fr"
                            ? "Récompense remise 🎁"
                            : "Recompensa entregada 🎁";
                        }
                        if (tx.type === "CASHBACK_EARNED") {
                          return isPtsMode
                            ? locale === "fr"
                              ? "Points fidélité crédités"
                              : "Puntos de fidelidad añadidos"
                            : locale === "fr"
                              ? "Cashback crédité"
                              : "Cashback añadido";
                        }
                        if (tx.type === "CASHBACK_REDEEMED") {
                          return isPtsMode
                            ? locale === "fr"
                              ? "Points fidélité utilisés"
                              : "Puntos de fidelidad canjeados"
                            : locale === "fr"
                              ? "Cashback utilisé"
                              : "Cashback canjeado";
                        }
                        if (tx.type === "REVIEW_REWARD") {
                          return locale === "fr"
                            ? "Bonus avis Google Maps ⭐"
                            : "Bono reseña Google Maps ⭐";
                        }
                        if (tx.type === "REFERRAL" || tx.type === "REFERRAL_BONUS") {
                          return locale === "fr"
                            ? "Bonus parrainage 🎁"
                            : "Bono por invitación 🎁";
                        }
                        if (tx.type === "BIRTHDAY") {
                          return locale === "fr"
                            ? "Cadeau d'anniversaire 🎂"
                            : "Regalo de cumpleaños 🎂";
                        }
                        if (tx.type === "VIP_BONUS") {
                          return locale === "fr"
                            ? "Bonus VIP Gold 👑"
                            : "Bono VIP Oro 👑";
                        }
                        if (tx.type === "WELCOME_BONUS") {
                          return locale === "fr"
                            ? "Bonus de bienvenue 🎁"
                            : "Bono de bienvenida 🎁";
                        }
                        if (tx.note && !hasArabicScript(tx.note)) {
                          return tx.note;
                        }
                        return locale === "fr"
                          ? "Opération fidélité"
                          : "Movimiento de fidelidad";
                      })();

                      const stampUnit =
                        locale === "fr"
                          ? "tampon"
                          : locale === "es"
                            ? "sello"
                            : "ختم";

                      const isPositive =
                        (tx.cashbackDelta && tx.cashbackDelta > 0) ||
                        tx.stampsDelta > 0;

                      return (
                        <div
                          key={tx.id}
                          className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                tx.type === "REWARD_REDEEMED"
                                  ? "bg-amber-500/15 text-amber-700"
                                  : tx.type === "REVIEW_REWARD"
                                    ? "bg-amber-500/15 text-amber-600"
                                    : tx.cashbackDelta
                                      ? "bg-[#F85B04]/15 text-[#DA5004]"
                                      : "bg-emerald-500/15 text-emerald-700"
                              }`}
                            >
                              {tx.type === "REWARD_REDEEMED" ? (
                                <Gift className="w-4 h-4" aria-hidden="true" />
                              ) : tx.type === "REVIEW_REWARD" ? (
                                <Star className="w-4 h-4" aria-hidden="true" />
                              ) : tx.cashbackDelta ? (
                                <Coins className="w-4 h-4" aria-hidden="true" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-[#161514] block leading-snug">
                                {txTitle}
                              </span>
                              <span className="text-[11px] text-[#161514]/65 block mt-0.5">
                                {formatTimeAgo(tx.createdAt, locale)}
                              </span>
                            </div>
                          </div>

                          <span
                            className={`font-mono font-extrabold text-xs tabular-nums shrink-0 ${
                              isPositive ? "text-[#DA5004]" : "text-amber-700"
                            }`}
                          >
                            {tx.cashbackDelta
                              ? `${tx.cashbackDelta > 0 ? "+" : "-"}${formatCashbackBalance(
                                  Math.abs(tx.cashbackDelta),
                                  merchant.cashbackType,
                                  currency,
                                  locale
                                )}`
                              : `${tx.stampsDelta > 0 ? "+" : ""}${formatStamps(tx.stampsDelta)} ${stampUnit}`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </section>
        )}
      </div>

      {/* Footer Merchant Identity (Aligned with JoinFormClient, no outbound main/admin links) */}
      <footer className="py-6 text-center space-y-2 text-[11px] text-[#161514]/65 font-medium">
        <div className="flex items-center justify-center gap-2">
          <Lock className="w-3.5 h-3.5 text-[#DA5004]" />
          <span>
            {locale === "fr"
              ? "Apple Wallet & Google Wallet • 100% Chiffré"
              : locale === "es"
                ? "Apple Wallet & Google Wallet • 100% Cifrado"
                : "Apple Wallet & Google Wallet • مشفّرة 100%"}
          </span>
        </div>
        <p className="text-[11px] font-medium text-[#161514]/65">
          {locale === "fr"
            ? `Carte digitale officielle de ${merchant.name}`
            : locale === "es"
              ? `Tarjeta digital oficial de ${merchant.name}`
              : `البطاقة الرقمية الرسمية لـ ${merchant.name}`}
        </p>

        {walletContext && (walletContext.onLogout || walletContext.onDeleteAccount) && (
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            {walletContext.onLogout && (
              <button
                type="button"
                onClick={walletContext.onLogout}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[11px] font-bold text-[#161514] border border-[#161514]/15 hover:bg-[#EFEAE4] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>
                  {locale === "fr"
                    ? "Se déconnecter"
                    : locale === "es"
                      ? "Cerrar sesión"
                      : "تسجيل الخروج"}
                </span>
              </button>
            )}
            {walletContext.onDeleteAccount && (
              <button
                type="button"
                onClick={() => setIsDeleteAccountModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3.5 py-2 text-[11px] font-bold text-red-700 border border-red-200 hover:bg-red-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {locale === "fr"
                    ? "Supprimer mon compte"
                    : locale === "es"
                      ? "Eliminar mi cuenta"
                      : "حذف الحساب"}
                </span>
              </button>
            )}
          </div>
        )}

        <div className="pt-1 flex items-center justify-center gap-4 text-[11px] text-[#161514]/60">
          <a
            href={`https://walink.ma/privacy?lang=${locale}`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[#161514]"
          >
            {locale === "fr" ? "Confidentialité" : locale === "es" ? "Privacidad" : "سياسة الخصوصية"}
          </a>
          <a
            href={`https://walink.ma/support?lang=${locale}`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[#161514]"
          >
            {locale === "fr" ? "Assistance" : locale === "es" ? "Soporte" : "الدعم والمساعدة"}
          </a>
        </div>
      </footer>

      {isDeleteAccountModalOpen && walletContext?.onDeleteAccount && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="passhub-delete-account-title"
          className="fixed inset-0 z-50 flex items-center justify-center px-4"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <button
            type="button"
            aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            onClick={() => !isDeletingAccount && setIsDeleteAccountModalOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm cursor-default"
          />
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative z-10 w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-[#161514]/10 space-y-4 text-[#161514]"
          >
            <div className="flex items-center gap-2.5 text-red-700">
              <Trash2 className="w-5 h-5 shrink-0" />
              <h2 id="passhub-delete-account-title" className="text-base font-extrabold">
                {locale === "fr"
                  ? "Supprimer définitivement le compte ?"
                  : locale === "es"
                    ? "¿Eliminar tu cuenta permanentemente?"
                    : "هل تريد حذف حسابك نهائياً؟"}
              </h2>
            </div>
            <p className="text-xs text-[#161514]/75 leading-relaxed">
              {locale === "fr"
                ? "Toutes vos cartes de fidélité, vos tampons, votre solde cashback et votre historique seront supprimés de façon permanente."
                : locale === "es"
                  ? "Todas tus tarjetas de fidelidad, sellos, saldo e historial se eliminarán permanentemente."
                  : "سيتم حذف محفظتك وجميع بطاقات الولاء والأختام ورصيد النقاط وسجل المعاملات المرتبط برقم هاتفك بشكل نهائي لا يمكن التراجع عنه."}
            </p>
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={() => setIsDeleteAccountModalOpen(false)}
                className="flex-1 min-h-[44px] rounded-2xl bg-[#EFEAE4] text-[#161514] text-xs font-bold cursor-pointer"
              >
                {locale === "fr" ? "Annuler" : locale === "es" ? "Cancelar" : "إلغاء"}
              </button>
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={async () => {
                  setIsDeletingAccount(true);
                  try {
                    await walletContext.onDeleteAccount?.();
                    setIsDeleteAccountModalOpen(false);
                  } finally {
                    setIsDeletingAccount(false);
                  }
                }}
                className="flex-1 min-h-[44px] rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer"
              >
                {isDeletingAccount
                  ? locale === "fr"
                    ? "Suppression..."
                    : locale === "es"
                      ? "Eliminando..."
                      : "جاري الحذف..."
                  : locale === "fr"
                    ? "Confirmer la suppression"
                    : locale === "es"
                      ? "Confirmar eliminación"
                      : "تأكيد الحذف النهائي"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add to Wallet Modal & Spec Inspector */}
      {isWalletModalOpen && (
        <div
          dir={isRTL ? "rtl" : "ltr"}
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <div className="relative w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#161514]/10">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#DA5004]" />
                <h3 className="font-bold text-base text-[#161514]">
                  {locale === "fr"
                    ? "Enregistrer la carte"
                    : locale === "es"
                      ? "Guardar tarjeta en tu móvil"
                      : "حفظ البطاقة في الهاتف"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsWalletModalOpen(false)}
                aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
                className="p-1.5 rounded-xl hover:bg-[#EFEAE4] text-[#161514]/65"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Smart PWA Install Guide */}
            <div className={`space-y-3 ${isRTL ? "text-right" : "text-left"}`}>
              <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-2">
                <span className="font-bold text-xs text-[#DA5004] block">
                  {locale === "fr"
                    ? "🍎 Sur iPhone (Safari) :"
                    : locale === "es"
                      ? "🍎 En iPhone (Safari):"
                      : "🍎 على هواتف iPhone (Safari):"}
                </span>
                <p className="text-xs text-[#161514]/65 leading-relaxed">
                  {locale === "fr" ? (
                    <>
                      Appuyez sur le bouton Partager <strong>(Share ⎋)</strong> en bas, puis sélectionnez{" "}
                      <strong>&quot;Sur l&apos;écran d&apos;accueil&quot; (Add to Home Screen)</strong>.
                    </>
                  ) : locale === "es" ? (
                    <>
                      Pulsa el botón Compartir <strong>(Share ⎋)</strong> abajo y selecciona{" "}
                      <strong>&quot;Añadir a pantalla de inicio&quot; (Add to Home Screen)</strong>.
                    </>
                  ) : (
                    <>
                      اضغط على زر المشاركة <strong>(Share ⎋)</strong> أسفل الشاشة، ثم اختر{" "}
                      <strong>&quot;إضافة إلى الشاشة الرئيسية&quot; (Add to Home Screen)</strong>.
                    </>
                  )}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-2">
                <span className="font-bold text-xs text-[#DA5004] block">
                  {locale === "fr"
                    ? "🤖 Sur Android (Chrome) :"
                    : locale === "es"
                      ? "🤖 En Android (Chrome):"
                      : "🤖 على هواتف Android (Chrome):"}
                </span>
                <p className="text-xs text-[#161514]/65 leading-relaxed">
                  {locale === "fr" ? (
                    <>
                      Appuyez sur le menu (⋮) en haut à droite, puis choisissez{" "}
                      <strong>&quot;Installer l&apos;application&quot;</strong> ou Ajouter à l&apos;écran d&apos;accueil.
                    </>
                  ) : locale === "es" ? (
                    <>
                      Pulsa el menú (⋮) arriba a la derecha y selecciona{" "}
                      <strong>&quot;Instalar aplicación&quot;</strong> o Añadir a pantalla de inicio.
                    </>
                  ) : (
                    <>
                      اضغط على القائمة (⋮) أعلى اليمين، ثم اختر <strong>&quot;تثبيت التطبيق&quot; (Install App)</strong> أو إضافة إلى الشاشة.
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Developer PassKit Spec Inspector */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowJsonInspector(!showJsonInspector)}
                className="w-full py-2 px-3 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514]/65 text-xs flex items-center justify-between transition"
              >
                <span className="flex items-center gap-1.5">
                  <Code className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    {locale === "fr"
                      ? "Aperçu Apple Wallet (pass.json)"
                      : locale === "es"
                        ? "Vista Apple Wallet (pass.json)"
                        : "معاينة كود Apple Wallet (pass.json)"}
                  </span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${showJsonInspector ? "rotate-180" : ""
                    }`}
                />
              </button>

              {showJsonInspector && pkpassJson && (
                <div className="mt-2 p-3 bg-[#161514] rounded-xl border border-[#F85B04]/40 text-[10px] font-mono text-[#FA7F3B] max-h-48 overflow-y-auto text-left dir-ltr">
                  <pre>{JSON.stringify(pkpassJson, null, 2)}</pre>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsWalletModalOpen(false)}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] text-white font-bold text-xs shadow-md transition"
            >
              {locale === "fr" ? "Compris, merci" : locale === "es" ? "Entendido, gracias" : "فهمت، شكراً"}
            </button>
          </div>
        </div>
      )}

      {/* Google Wallet Modal (Diagnostic & Direct Save Link) */}
      {(!isNativeApp || nativePlatform !== "ios") &&
        googleWalletModal.isOpen && (
        <div
          dir={isRTL ? "rtl" : "ltr"}
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <div className="relative w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#161514]/10">
              <div className="flex items-center gap-2">
                <OfficialGoogleWalletIcon className="w-6 h-5 flex-shrink-0" />
                <h3 className="font-bold text-base text-[#161514]">Google Wallet (Android)</h3>
              </div>
              <button
                type="button"
                onClick={() => setGoogleWalletModal((prev) => ({ ...prev, isOpen: false }))}
                aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
                className="p-1.5 rounded-xl hover:bg-[#EFEAE4] text-[#161514]/65"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {googleWalletModal.configured && googleWalletModal.saveUrl ? (
              <div className={`space-y-3 ${isRTL ? "text-right" : "text-left"}`}>
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  <span>
                    {locale === "fr"
                      ? "Google Wallet est connecté et actif !"
                      : locale === "es"
                        ? "¡Google Wallet está conectado y activo!"
                        : "Google Wallet متصل ومفعل في الإنتاج بنجاح!"}
                  </span>
                </div>
                <p className="text-xs text-[#161514]/65 leading-relaxed">
                  {locale === "fr"
                    ? "Appuyez ci-dessous pour ajouter la carte directement à l'application Google Wallet sur votre téléphone :"
                    : locale === "es"
                      ? "Pulsa abajo para abrir el enlace y añadir la tarjeta directamente a Google Wallet:"
                      : "اضغط أدناه لفتح الرابط وإضافة البطاقة مباشرة إلى تطبيق Google Wallet على هاتفك:"}
                </p>
                <a
                  href={googleWalletModal.saveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-3 px-4 rounded-xl bg-[#161514] hover:bg-[#202C33] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md transition"
                >
                  <OfficialGoogleWalletIcon className="w-5 h-4" />
                  <span>{t.pass.addToGoogleWallet}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <div className={`space-y-3 ${isRTL ? "text-right" : "text-left"}`}>
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-600 flex-shrink-0" />
                  <span>
                    {locale === "fr"
                      ? "Carte Google Wallet prête via Walink API"
                      : locale === "es"
                        ? "Tarjeta Google Wallet lista vía Walink API"
                        : "Google Wallet جاهز برمجياً ومربوط بـ Walink API"}
                  </span>
                </div>
                <p className="text-xs text-[#161514]/65 leading-relaxed">
                  {locale === "fr"
                    ? "Structure de carte (LoyaltyClass & LoyaltyObject) prête avec tampons, points et notifications en direct."
                    : locale === "es"
                      ? "Estructura de tarjeta (LoyaltyClass y LoyaltyObject) lista con sellos, puntos y notificaciones en vivo."
                      : "تم توليد معمارية البطاقة (LoyaltyClass & LoyaltyObject) بنجاح مع دعم الأختام والكاش باك والتنبيهات المباشرة."}
                </p>

                {/* Developer Payload Inspector */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowGoogleJsonInspector(!showGoogleJsonInspector)}
                    className="w-full py-2 px-3 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514]/65 text-xs flex items-center justify-between transition"
                  >
                    <span className="flex items-center gap-1.5">
                      <Code className="w-3.5 h-3.5 text-[#DA5004]" />
                      <span>
                        {locale === "fr"
                          ? "Aperçu Google Wallet Payload"
                          : locale === "es"
                            ? "Vista previa Google Wallet Payload"
                            : "معاينة حزمة Google Wallet Payload"}
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${showGoogleJsonInspector ? "rotate-180" : ""
                        }`}
                    />
                  </button>

                  {showGoogleJsonInspector && googleWalletModal.previewPayload && (
                    <div className="mt-2 space-y-2">
                      <div className="p-3 bg-[#161514] rounded-xl border border-[#F85B04]/40 text-[10px] font-mono text-[#FA7F3B] max-h-48 overflow-y-auto text-left dir-ltr">
                        <pre>{JSON.stringify(googleWalletModal.previewPayload, null, 2)}</pre>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (googleWalletModal.previewPayload) {
                            navigator.clipboard.writeText(
                              JSON.stringify(googleWalletModal.previewPayload, null, 2)
                            );
                            setCopiedGooglePayload(true);
                            setTimeout(() => setCopiedGooglePayload(false), 2000);
                          }
                        }}
                        className="w-full py-1.5 px-3 rounded-lg bg-[#DCE0D4] hover:bg-[#C8D1BE] text-xs font-medium text-[#161514] flex items-center justify-center gap-1.5 transition"
                      >
                        {copiedGooglePayload ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>
                              {locale === "fr"
                                ? "Données copiées !"
                                : locale === "es"
                                  ? "¡Datos copiados!"
                                  : "تم نسخ البيانات!"}
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>
                              {locale === "fr"
                                ? "Copier le JSON"
                                : locale === "es"
                                  ? "Copiar JSON"
                                  : "نسخ كود JSON"}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setGoogleWalletModal((prev) => ({ ...prev, isOpen: false }))}
              className="w-full py-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] font-semibold text-xs transition"
            >
              {locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            </button>
          </div>
        </div>
      )}

      {/* Unified iOS & Android Home Screen Visual Guide Modal */}
      {isAndroidInstallModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#161514]/10">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-[#F85B04]/10 text-[#DA5004] flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#161514]">
                    {locale === "ar"
                      ? "تثبيت البطاقة على الشاشة الرئيسية"
                      : locale === "fr"
                        ? "Ajouter à l'écran d'accueil"
                        : "Añadir a la pantalla de inicio"}
                  </h3>
                  <span className="text-[10px] text-[#161514]/65 block">
                    {merchant.name} • {isIos ? "iPhone / iPad" : "Android"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAndroidInstallModalOpen(false)}
                aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
                className="w-11 h-11 rounded-xl hover:bg-[#EFEAE4] text-[#161514]/65 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIos ? (
              <div className="space-y-3 text-xs">
                {isIosNonSafari && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                    <p className="text-[11px] font-bold leading-relaxed">
                      {locale === "fr"
                        ? "Vous ouvrez cette page hors de Safari. Copiez le lien et ouvrez-le dans Safari pour ajouter la carte et recevoir les notifications :"
                        : locale === "es"
                          ? "Estás fuera de Safari. Copia el enlace y ábrelo en Safari para añadir la tarjeta y recibir notificaciones:"
                          : "أنت تفتح البطاقة حالياً خارج متصفح Safari. انسخ الرابط وافتحه في Safari لتتمكن من إضافتها للشاشة الرئيسية وتلقي الإشعارات:"}
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(window.location.href);
                          setCopiedPassLink(true);
                          setTimeout(() => setCopiedPassLink(false), 2500);
                        } catch {
                          // fallback ignored
                        }
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      {copiedPassLink ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>
                            {locale === "fr"
                              ? "Lien copié !"
                              : locale === "es"
                                ? "¡Enlace copiado!"
                                : "تم نسخ الرابط بنجاح!"}
                          </span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>
                            {locale === "fr"
                              ? "Copier le lien pour Safari"
                              : locale === "es"
                                ? "Copiar enlace para Safari"
                                : "📋 نسخ الرابط لفتحه في Safari"}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                <p className="text-[11px] text-[#161514]/65 leading-relaxed">
                  {locale === "fr"
                    ? "Pour ajouter votre carte sur iPhone et activer les alertes sur l'écran verrouillé :"
                    : locale === "es"
                      ? "Para añadir tu tarjeta en iPhone y activar alertas en la pantalla bloqueada:"
                      : "لإضافة بطاقتك على شاشة الآيفون وتلقي إشعارات الأختام والعروض حتى والشاشة مقفلة:"}
                </p>

                {/* Step 1 iOS */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    1
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? "Appuyez sur Partager (Share ⎋)"
                        : locale === "es"
                          ? "Pulsa el botón Compartir (Share ⎋)"
                          : "اضغط على زر المشاركة (Share ⎋)"}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? "En bas au centre de votre navigateur Safari."
                        : locale === "es"
                          ? "En la barra inferior de Safari."
                          : "الموجود أسفل شاشة متصفح Safari."}
                    </span>
                  </div>
                </div>

                {/* Step 2 iOS */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    2
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? 'Choisissez "Sur l\'écran d\'accueil"'
                        : locale === "es"
                          ? 'Selecciona "Añadir a pantalla de inicio"'
                          : 'اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen)'}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? "Puis appuyez sur Ajouter en haut à droite."
                        : locale === "es"
                          ? "Luego pulsa Añadir arriba a la derecha."
                          : 'ثم اضغط "إضافة" أعلى الشاشة.'}
                    </span>
                  </div>
                </div>

                {/* Step 3 iOS */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    3
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? "Ouvrez l'icône et activez les notifications 🔔"
                        : locale === "es"
                          ? "Abre el icono y activa las notificaciones 🔔"
                          : "افتح أيقونة البطاقة وفعل الإشعارات بنقرة واحدة 🔔"}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? "Apple exige d'ouvrir l'icône de l'écran d'accueil pour recevoir les alertes."
                        : locale === "es"
                          ? "Apple requiere abrir la tarjeta desde el inicio para recibir alertas."
                          : "سيظهر لك زر تفعيل الإشعارات فور فتح الأيقونة من الشاشة الرئيسية."}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <p className="text-[11px] text-[#161514]/65 leading-relaxed">
                  {locale === "fr"
                    ? "Pour ajouter votre carte à l'écran d'accueil et recevoir les notifications :"
                    : locale === "es"
                      ? "Para añadir tu tarjeta a la pantalla de inicio y recibir notificaciones:"
                      : "لإضافة بطاقتك مباشرة إلى شاشة هاتفك والوصول إليها بنقرة واحدة كأي تطبيق:"}
                </p>

                {/* Step 1 Android */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    1
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? "Appuyez sur le menu (⋮)"
                        : locale === "es"
                          ? "Pulsa el menú (⋮)"
                          : "اضغط على زر القائمة (⋮)"}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? "En haut à droite de votre navigateur Chrome."
                        : locale === "es"
                          ? "Arriba a la derecha en tu navegador Chrome."
                          : "في الزاوية العليا لمتصفح Chrome أو Samsung Internet."}
                    </span>
                  </div>
                </div>

                {/* Step 2 Android */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    2
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? 'Choisissez "Ajouter à l\'écran d\'accueil" ou "Installer"'
                        : locale === "es"
                          ? 'Selecciona "Añadir a pantalla de inicio" o "Instalar"'
                          : 'اختر "إضافة إلى الشاشة الرئيسية" أو "تثبيت التطبيق"'}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? `L'icône ${merchant.name} apparaîtra sur votre écran d'accueil !`
                        : locale === "es"
                          ? `¡El icono de ${merchant.name} aparecerá en tu pantalla de inicio!`
                          : `ستظهر أيقونة التطبيق في شاشتك وتفتح بطاقتك مباشرة!`}
                    </span>
                  </div>
                </div>

                {/* Step 3 Android */}
                <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-[#F85B04] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                    3
                  </div>
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#161514] block">
                      {locale === "fr"
                        ? "Ouvrez l'application et activez les notifications 🔔"
                        : locale === "es"
                          ? "Abre la aplicación y activa las notificaciones 🔔"
                          : "افتح التطبيق من الشاشة الرئيسية وفعّل الإشعارات 🔔"}
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {locale === "fr"
                        ? "Appuyez sur Activer dès l'ouverture pour recevoir vos alertes."
                        : locale === "es"
                          ? "Pulsa Activar al abrirla para recibir tus alertas."
                          : "اضغط زر التفعيل داخل التطبيق المثبت لضمان وصول كل الإشعارات."}
                    </span>
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsAndroidInstallModalOpen(false)}
              className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#F85B04] hover:bg-[#E25102] text-white font-bold text-xs shadow-sm transition cursor-pointer"
            >
              {locale === "fr" ? "Compris" : locale === "es" ? "Entendido" : "حسناً، فهمت"}
            </button>
          </div>
        </div>
      )}

      {/* App Shell Sticky Bottom Navigation + Universal Camera Scan FAB */}
      <nav
        aria-label={
          locale === "fr"
            ? "Navigation du portefeuille"
            : locale === "es"
              ? "Navegación de la cartera"
              : "شريط التنقل السريع للمحفظة"
        }
        className="fixed bottom-0 left-0 right-0 z-40 max-w-[430px] mx-auto bg-white/95 backdrop-blur-md border-t border-[#161514]/10 shadow-[0_-6px_24px_rgba(22,21,20,0.08)] px-4"
        style={{
          paddingTop: "8px",
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)",
        }}
      >
        <div className="grid grid-cols-3 items-end gap-2">
          {/* Tab 1: My Card */}
          <button
            type="button"
            onClick={() => handleSwitchNavTab("card")}
            aria-current={appNavTab === "card" ? "page" : undefined}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 transition-colors cursor-pointer touch-manipulation ${appNavTab === "card"
              ? "text-[#DA5004] font-bold"
              : "text-[#161514]/65 hover:text-[#161514] font-semibold"
              }`}
          >
            <CreditCard className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px]">
              {locale === "fr"
                ? "Ma carte"
                : locale === "es"
                  ? "Mi tarjeta"
                  : "بطاقتي"}
            </span>
          </button>

          {/* Center Elevated FAB: Camera QR Scan */}
          <div className="flex flex-col items-center -mt-6">
            <button
              type="button"
              onClick={() => setIsQrScannerOpen(true)}
              aria-label={
                locale === "fr"
                  ? "Scanner un QR"
                  : locale === "es"
                    ? "Escanear QR"
                    : "مسح QR متجر"
              }
              className="w-14 h-14 min-h-[44px] min-w-[44px] rounded-full bg-gradient-to-br from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white shadow-lg shadow-[#F85B04]/35 border-4 border-white flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
            >
              <Camera className="w-6 h-6" aria-hidden="true" />
            </button>
            <span className="text-[10px] font-extrabold text-[#DA5004] mt-0.5">
              {locale === "fr"
                ? "Scanner QR"
                : locale === "es"
                  ? "Escanear"
                  : "مسح QR"}
            </span>
          </div>

          {/* Tab 3: Dedicated Activity Page */}
          <button
            type="button"
            onClick={() => handleSwitchNavTab("activity")}
            aria-current={appNavTab === "activity" ? "page" : undefined}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 transition-colors cursor-pointer touch-manipulation ${appNavTab === "activity"
              ? "text-[#DA5004] font-bold"
              : "text-[#161514]/65 hover:text-[#161514] font-semibold"
              }`}
          >
            <History className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px]">
              {locale === "fr"
                ? "Activité"
                : locale === "es"
                  ? "Actividad"
                  : "السجل"}
            </span>
          </button>
        </div>
      </nav>

      {/* Consolidated 2-Second Smart Push Notification Popup */}
      {showPushPopup && !notificationsEnabled && !pushPermissionDenied && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            locale === "fr"
              ? "Activer les notifications"
              : locale === "es"
                ? "Activar notificaciones"
                : "تفعيل الإشعارات"
          }
          className="fixed inset-0 z-50 flex items-center justify-center px-4 animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <button
            type="button"
            onClick={dismissPushPopup}
            aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm cursor-default"
          />
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative z-10 w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4"
          >
            <button
              type="button"
              onClick={dismissPushPopup}
              aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
              className="absolute top-4 end-4 min-h-[44px] min-w-[44px] rounded-full bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514]/75 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#F9742A] to-[#F85B04] text-white flex items-center justify-center shadow-md shadow-[#F85B04]/25">
              <BellRing className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h2 className="text-base font-extrabold text-[#161514]">
                {locale === "fr"
                  ? "Recevez vos récompenses en direct 🔔"
                  : locale === "es"
                    ? "Recibe tus recompensas en directo 🔔"
                    : "تفعيل إشعارات البطاقة والعروض 🔔"}
              </h2>
              <p className="text-xs text-[#161514]/70 leading-relaxed">
                {isIos && !isStandalone
                  ? locale === "fr"
                    ? "Sur iPhone, ajoutez d'abord votre carte à l'écran d'accueil via Safari pour activer les notifications sur l'écran verrouillé."
                    : locale === "es"
                      ? "En iPhone, añade primero tu tarjeta a la pantalla de inicio desde Safari para activar las notificaciones."
                      : "على الآيفون: أضف البطاقة إلى الشاشة الرئيسية أولاً عبر Safari لتتمكن من تلقي الإشعارات فوراً."
                  : locale === "fr"
                    ? "Activez les notifications pour être alerté instantanément à chaque nouveau tampon, points ajoutés ou offre spéciale."
                    : locale === "es"
                      ? "Activa las notificaciones para enterarte al instante de cada sello, puntos acumulados o promoción exclusiva."
                      : "فعّل الإشعارات لتصلك تنبيهات الأختام والنقاط والمكافآت فورياً على شاشة هاتفك."}
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={isSubscribingPush}
                onClick={async () => {
                  if (isIos && !isStandalone) {
                    dismissPushPopup();
                    setIsAndroidInstallModalOpen(true);
                    return;
                  }
                  await handleEnablePush();
                }}
                className="w-full min-h-[44px] px-4 py-3 rounded-2xl bg-[#F85B04] hover:bg-[#E25102] text-white text-xs font-extrabold shadow-md shadow-[#F85B04]/25 transition active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <BellRing className="w-4 h-4" />
                <span>
                  {isIos && !isStandalone
                    ? locale === "fr"
                      ? "Ajouter à l'écran d'accueil"
                      : locale === "es"
                        ? "Añadir a pantalla de inicio"
                        : "خطوات الإضافة للشاشة الرئيسية"
                    : isSubscribingPush
                      ? locale === "fr"
                        ? "Activation..."
                        : locale === "es"
                          ? "Activando..."
                          : "جاري التفعيل..."
                      : locale === "fr"
                        ? "Activer les notifications"
                        : locale === "es"
                          ? "Activar notificaciones"
                          : "تفعيل الإشعارات الآن"}
                </span>
              </button>

              <button
                type="button"
                onClick={dismissPushPopup}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-xs font-bold transition cursor-pointer"
              >
                {locale === "fr" ? "Plus tard" : locale === "es" ? "Más tarde" : "لاحقاً"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-Earn Google Maps 5-Star Review Reward Popup */}
      {showReviewPopup && isMerchantReviewEligible && customer.isActivated === true && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            locale === "fr"
              ? `Évaluer ${merchant.name}`
              : locale === "es"
                ? `Valorar ${merchant.name}`
                : `تقييم ${merchant.name}`
          }
          className="fixed inset-0 z-50 flex items-center justify-center px-4 animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <button
            type="button"
            onClick={() => setShowReviewPopup(false)}
            aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm cursor-default"
          />
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative z-10 w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4"
          >
            <button
              type="button"
              onClick={() => setShowReviewPopup(false)}
              aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
              className="absolute top-4 end-4 min-h-[44px] min-w-[44px] rounded-full bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514]/75 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2.5">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 border border-amber-300 text-amber-600 flex items-center justify-center shrink-0">
                <Star className="w-6 h-6 fill-amber-500 text-amber-500" />
              </div>
              <div className="pe-8">
                <span className="inline-block text-[10px] font-bold text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded-full mb-1">
                  {isCashback
                    ? normalizeCashbackType(merchant.cashbackType) === "POINTS"
                      ? locale === "fr"
                        ? "+Bonus Points 🎁"
                        : locale === "es"
                          ? "+Bono Puntos 🎁"
                          : "مكافأة نقاط 🎁"
                      : locale === "fr"
                        ? "+Bonus Cashback 🎁"
                        : locale === "es"
                          ? "+Bono Cashback 🎁"
                          : "مكافأة كاش باك 🎁"
                    : locale === "fr"
                      ? "+0,5 Tampon ⭐"
                      : locale === "es"
                        ? "+0,5 Sello ⭐"
                        : "+0.5 ختم ⭐"}
                </span>
                <h2 className="text-base font-extrabold text-[#161514] leading-snug">
                  {locale === "fr"
                    ? `Vous avez aimé ${merchant.name} ?`
                    : locale === "es"
                      ? `¿Te gustó ${merchant.name}?`
                      : `هل أعجبتك الخدمة في ${merchant.name}؟`}
                </h2>
              </div>
            </div>

            <p className="text-xs text-[#161514]/70 leading-relaxed">
              {locale === "fr"
                ? isCashback
                  ? normalizeCashbackType(merchant.cashbackType) === "POINTS"
                    ? "Laissez un avis 5 étoiles sur Google Maps et recevez un bonus de points directement sur votre carte !"
                    : "Laissez un avis 5 étoiles sur Google Maps et recevez un bonus cashback directement dans votre portefeuille !"
                  : "Laissez un avis 5 étoiles sur Google Maps et recevez immédiatement +0,5 tampon bonus sur votre carte !"
                : locale === "es"
                  ? isCashback
                    ? normalizeCashbackType(merchant.cashbackType) === "POINTS"
                      ? "¡Deja una reseña de 5 estrellas en Google Maps y recibe puntos extra directamente en tu tarjeta!"
                      : "¡Deja una reseña de 5 estrellas en Google Maps y recibe un bono cashback en tu cartera!"
                    : "¡Deja una reseña de 5 estrellas en Google Maps y recibe +0,5 sello extra en tu tarjeta!"
                  : isCashback
                    ? normalizeCashbackType(merchant.cashbackType) === "POINTS"
                      ? "قيّم متجرنا بـ 5 نجوم على خرائط Google واحصل فوراً على مكافأة نقاط تضاف إلى رصيدك!"
                      : "قيّم متجرنا بـ 5 نجوم على خرائط Google واحصل فوراً على مكافأة كاش باك تضاف إلى محفظتك!"
                    : "قيّم متجرنا بـ 5 نجوم على خرائط Google واحصل فوراً على نصف ختم (+0.5 ختم) إضافي في بطاقتك!"}
            </p>

            {customer.hasClaimedReviewReward || reviewStatus === "claimed" ? (
              <div className="space-y-3">
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    {locale === "fr"
                      ? "✓ Récompense d'avis reçue !"
                      : locale === "es"
                        ? "✓ ¡Recompensa por reseña recibida!"
                        : "✓ تم استلام مكافأة التقييم بنجاح!"}
                  </span>
                </div>
                {reviewNotice && (
                  <p className="text-xs font-semibold text-emerald-700 leading-relaxed">
                    {reviewNotice}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setShowReviewPopup(false)}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-2xl bg-[#F85B04] hover:bg-[#E25102] text-white font-bold text-xs transition cursor-pointer"
                >
                  {locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
                </button>
              </div>
            ) : reviewStatus === "verifying" ? (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 font-bold text-xs text-center animate-pulse">
                {locale === "fr"
                  ? "⏳ Vérification de votre avis en cours..."
                  : locale === "es"
                    ? "⏳ Verificando tu reseña..."
                    : "⏳ جاري التحقق من تقييمك..."}
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={handleStartGoogleReview}
                  className="w-full min-h-[44px] px-4 py-3 rounded-2xl bg-[#F85B04] hover:bg-[#E25102] text-white font-extrabold text-xs shadow-md shadow-[#F85B04]/25 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
                >
                  <Star className="w-4 h-4 fill-white text-white" />
                  <span>
                    {locale === "fr"
                      ? "Noter 5★ sur Google Maps & Recevoir le bonus"
                      : locale === "es"
                        ? "Valorar 5★ en Google Maps y recibir bono"
                        : "تقييم 5 نجوم في خرائط Google واستلام المكافأة"}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
                {reviewNotice && (
                  <p className="text-[11px] font-medium text-rose-600 text-center">
                    {reviewNotice}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setShowReviewPopup(false)}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-xs font-bold transition cursor-pointer"
                >
                  {locale === "fr" ? "Plus tard" : locale === "es" ? "Más tarde" : "لاحقاً"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Unread Notifications Center Modal (marks read on open, clears on close) */}
      {isNotifModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="passhub-unread-notifs-title"
          className="fixed inset-0 z-50 flex items-center justify-center px-4 animate-in fade-in duration-200"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
            paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
          }}
        >
          <button
            type="button"
            onClick={handleCloseNotificationsModal}
            aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm cursor-default"
          />
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative z-10 w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-5 text-[#161514] flex flex-col max-h-[78dvh] space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#161514]/10">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-[#F85B04]/10 text-[#F85B04] flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="passhub-unread-notifs-title"
                    className="text-sm font-extrabold text-[#161514]"
                  >
                    {locale === "fr"
                      ? "Notifications"
                      : locale === "es"
                        ? "Notificaciones"
                        : "الإشعارات"}
                  </h2>
                  <p className="text-[11px] text-[#161514]/60">
                    {locale === "fr"
                      ? "Marquées comme lues à la fermeture"
                      : locale === "es"
                        ? "Se limpiarán al cerrar esta ventana"
                        : "تُحذف من هنا تلقائياً بعد الإغلاق"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseNotificationsModal}
                aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
                className="min-h-[44px] min-w-[44px] rounded-full bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514]/75 flex items-center justify-center transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pe-0.5">
              {viewedNotifications.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-[#EFEAE4] text-[#161514]/45 flex items-center justify-center">
                    <Bell className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <p className="text-xs font-bold text-[#161514]/70">
                    {locale === "fr"
                      ? "Aucune nouvelle notification pour le moment"
                      : locale === "es"
                        ? "No hay notificaciones sin leer por ahora"
                        : "لا توجد إشعارات غير مقروءة حالياً"}
                  </p>
                </div>
              ) : (
                viewedNotifications.map((item) => {
                  const display = resolveNotificationItemDisplay(
                    item,
                    locale,
                    merchant
                  );
                  const safeActionUrl = isSafeNotificationActionUrl(item.actionUrl)
                    ? item.actionUrl
                    : null;

                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-2xl bg-[#EFEAE4]/65 border border-[#161514]/10 flex items-start gap-3"
                    >
                      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F9742A] to-[#F85B04] text-white flex items-center justify-center shrink-0 shadow-sm">
                        {item.type === "REWARD" || item.type === "WINBACK" ? (
                          <Gift className="w-4 h-4" aria-hidden="true" />
                        ) : item.type === "CASHBACK" ? (
                          <Coins className="w-4 h-4" aria-hidden="true" />
                        ) : item.type === "RADAR" ? (
                          <MapPin className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Sparkles className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-[#161514] truncate">
                            {display.title}
                          </span>
                          <span className="text-[10px] text-[#161514]/55 font-medium shrink-0">
                            {formatTimeAgo(item.createdAt, locale)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#161514]/75 leading-relaxed">
                          {display.body}
                        </p>
                        {safeActionUrl && (
                          <div className="pt-1">
                            <a
                              href={safeActionUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#DA5004] hover:underline"
                            >
                              <span>
                                {locale === "fr"
                                  ? "Ouvrir"
                                  : locale === "es"
                                    ? "Abrir"
                                    : "فتح الرابط"}
                              </span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <button
              type="button"
              onClick={handleCloseNotificationsModal}
              className="w-full min-h-[44px] rounded-2xl bg-[#161514] hover:bg-[#2C2A28] text-white text-xs font-extrabold transition cursor-pointer"
            >
              {locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
            </button>
          </div>
        </div>
      )}

      {/* Universal Multi-Store & Self-Stamp Customer Camera QR Scanner Modal */}
      <CustomerQrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => {
          setIsQrScannerOpen(false);
          if (pendingReviewTxIdRef.current) {
            const txId = pendingReviewTxIdRef.current;
            pendingReviewTxIdRef.current = null;
            triggerReviewPopupForTx(txId);
          }
        }}
        locale={locale}
        merchant={{
          name: merchant.name,
          slug: merchant.slug,
          stampsRequired: merchant.stampsRequired,
          rewardName: merchant.rewardName,
        }}
        customer={{
          name: customer.name,
          passSerial: customer.passSerial,
          loyaltyType: customer.loyaltyType,
          stamps: customer.stamps,
        }}
        walletCards={
          walletContext
            ? walletContext.cards.map(
              (entry): WalletCardSummary => ({
                passSerial: entry.customer.passSerial,
                merchantId: entry.merchant.id,
                merchantSlug: entry.merchant.slug,
                merchantName: entry.merchant.name,
                loyaltyType: entry.customer.loyaltyType,
                stampMethod: entry.merchant.stampMethod,
              })
            )
            : [
              {
                passSerial: customer.passSerial,
                merchantId: merchant.id,
                merchantSlug: merchant.slug,
                merchantName: merchant.name,
                loyaltyType: customer.loyaltyType || "STAMPS",
                stampMethod: merchant.stampMethod,
              },
            ]
        }
        onStampSuccess={handleSelfStampSuccess}
        onWalletCardAdded={walletContext?.onWalletCardAdded}
        onSelectExistingCard={walletContext?.onSelectCard}
      />
    </div>
  );
}
