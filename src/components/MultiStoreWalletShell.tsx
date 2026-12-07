"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Camera,
  Lock,
  Sparkles,
  Smartphone,
  ShieldCheck,
  AlertCircle,
  Share2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  UserPlus,
  LogOut,
  Trash2,
  Gift,
  Coins,
  MapPin,
  RefreshCw,
} from "lucide-react";
import type { CustomerWalletPayload, WalletCardEntry } from "@/lib/customer-session";
import type { SelfStampSuccessPayload } from "@/components/CustomerQrScannerModal";
import CustomerQrScannerModal from "@/components/CustomerQrScannerModal";
import CustomerPassHubClient from "@/components/CustomerPassHubClient";
import { CustomerLocaleHeaderShell } from "@/components/CustomerLocaleFlags";
import {
  CUSTOMER_LOCALE_KEY,
  CUSTOMER_LOCALE_MANUAL_KEY,
  resolveClientCustomerLocale,
  resolveLocalizedFeedbackText,
} from "@/lib/customer-locale";
import { getLocalizedRewardName } from "@/lib/i18n/rewards";
import {
  formatPhoneInputValue,
  isValidMoroccanPhone,
  normalizeMoroccanPhone,
} from "@/lib/utils";
import { Locale } from "@/lib/i18n/translations";
import { getInviteUrl } from "@/lib/urls";
import {
  getCachedNativePushDevice,
  initNativeShell,
  isCapacitorNative,
  registerNativePushNotifications,
  syncNativePushTokenToServer,
  triggerNativeHaptic,
  unregisterNativePushTokenFromServer,
} from "@/lib/native-bridge";
import type { PublicWalletStoreSummary } from "@/app/api/wallet/stores/route";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface MultiStoreWalletShellProps {
  initialIdentity: CustomerWalletPayload["identity"] | null;
  initialCards: WalletCardEntry[];
  initialActiveSerial?: string | null;
  needsUnlock?: boolean;
  needsBootstrap?: boolean;
  bootstrapPassSerial?: string | null;
  bootstrapToken?: string | null;
  initialLocale?: Locale;
}

export default function MultiStoreWalletShell({
  initialIdentity,
  initialCards,
  initialActiveSerial = null,
  needsUnlock = false,
  needsBootstrap = false,
  bootstrapPassSerial = null,
  bootstrapToken = null,
  initialLocale = "fr",
}: MultiStoreWalletShellProps) {
  const [identity, setIdentity] = useState<CustomerWalletPayload["identity"] | null>(
    initialIdentity
  );
  const [cards, setCards] = useState<WalletCardEntry[]>(initialCards);
  const [locked, setLocked] = useState<boolean>(needsUnlock);

  const pickInitialSerial = (): string | null => {
    if (
      initialActiveSerial &&
      initialCards.some((c) => c.customer.passSerial === initialActiveSerial)
    ) {
      return initialActiveSerial;
    }
    if (
      initialIdentity?.defaultPassSerial &&
      initialCards.some(
        (c) => c.customer.passSerial === initialIdentity.defaultPassSerial
      )
    ) {
      return initialIdentity.defaultPassSerial;
    }
    return initialCards[0]?.customer.passSerial ?? null;
  };

  const [activeSerial, setActiveSerial] = useState<string | null>(pickInitialSerial);
  const [activeNavTab, setActiveNavTab] = useState<"card" | "activity">("card");
  const [pinningDefault, setPinningDefault] = useState(false);

  // Locale state (scoped ONLY to customer wallet/pass; defaults to French when device language is not ar/fr/es)
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const initializedLocaleRef = useRef(false);

  const handleLocaleChange = useCallback((nextLocale: Locale): void => {
    setLocaleState(nextLocale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = nextLocale;
      document.documentElement.dir = nextLocale === "ar" ? "rtl" : "ltr";
    }
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(CUSTOMER_LOCALE_KEY, nextLocale);
        localStorage.setItem(CUSTOMER_LOCALE_MANUAL_KEY, "1");
      } catch {
        // Ignore storage write errors
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("lang", nextLocale);
        window.history.replaceState({}, "", url.toString());
      } catch {
        // Ignore history.replaceState restrictions in embedded WebViews
      }
    }
  }, []);

  const setLocale = handleLocaleChange;

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale]);
  const [authTab, setAuthTab] = useState<"unlock" | "register">("register");
  const [unlockPhone, setUnlockPhone] = useState("");
  const [unlockFirstName, setUnlockFirstName] = useState("");
  const [unlockPin, setUnlockPin] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockLoading, setUnlockLoading] = useState(false);

  // Registration state
  const [regName, setRegName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [scannedStore, setScannedStore] = useState<PublicWalletStoreSummary | null>(
    null
  );
  const [selectedLoyaltyType, setSelectedLoyaltyType] = useState<
    "STAMPS" | "CASHBACK"
  >("STAMPS");
  const [regWithoutQr, setRegWithoutQr] = useState(false);
  const [regScannerOpen, setRegScannerOpen] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState(false);

  // Empty wallet & native shell state
  const [emptyScannerOpen, setEmptyScannerOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIosDevice, setIsIosDevice] = useState(false);
  const [isStandaloneMode, setIsStandaloneMode] = useState(false);
  const [isNativeApp, setIsNativeApp] = useState(false);

  const lockedRef = useRef<boolean>(locked);
  const localeRef = useRef<Locale>(locale);
  const modalStateRef = useRef({
    regScannerOpen: false,
    emptyScannerOpen: false,
    deleteConfirmOpen: false,
  });

  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    modalStateRef.current = {
      regScannerOpen,
      emptyScannerOpen,
      deleteConfirmOpen,
    };
  }, [deleteConfirmOpen, emptyScannerOpen, regScannerOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!initializedLocaleRef.current) {
      initializedLocaleRef.current = true;
      setLocaleState(resolveClientCustomerLocale(initialLocale));
    }

    const ua = navigator.userAgent || "";
    const nativeRuntime = isCapacitorNative();
    setIsNativeApp(nativeRuntime);
    setIsIosDevice(/iPad|iPhone|iPod/i.test(ua));
    setIsStandaloneMode(
      nativeRuntime ||
        window.matchMedia?.("(display-mode: standalone)").matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    );

    let cleanupNative: (() => void) | null = null;
    if (nativeRuntime) {
      void registerNativePushNotifications((device) => {
        if (!lockedRef.current) {
          void syncNativePushTokenToServer(localeRef.current, device);
        }
      });
      void initNativeShell({
        onDeepLink: (incomingUrl) => {
          try {
            const parsed = new URL(incomingUrl);
            if (
              parsed.hostname === "wclient.walink.ma" ||
              parsed.hostname === "wjoin.walink.ma" ||
              parsed.hostname === "walink.ma"
            ) {
              window.location.assign(parsed.toString());
            }
          } catch {
            // ignore malformed deep links
          }
        },
        onPushTap: (relativePath) => {
          window.location.assign(relativePath);
        },
        onBackButton: () => {
          if (modalStateRef.current.regScannerOpen) {
            setRegScannerOpen(false);
            return true;
          }
          if (modalStateRef.current.emptyScannerOpen) {
            setEmptyScannerOpen(false);
            return true;
          }
          if (modalStateRef.current.deleteConfirmOpen) {
            setDeleteConfirmOpen(false);
            return true;
          }
          return false;
        },
      }).then((fn) => {
        cleanupNative = fn;
      });
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    if (!nativeRuntime && "serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/api/sw", { scope: "/", updateViaCache: "none" })
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      cleanupNative?.();
    };
  }, [initialLocale]);

  // Ensure any cached native APNs/FCM token syncs to DB immediately once a wallet session becomes active
  useEffect(() => {
    if (!isNativeApp || locked || !identity?.phone) return;
    const cached = getCachedNativePushDevice();
    if (cached) {
      void syncNativePushTokenToServer(locale, cached);
    } else {
      void registerNativePushNotifications((device) => {
        if (!lockedRef.current) {
          void syncNativePushTokenToServer(localeRef.current, device);
        }
      });
    }
  }, [identity?.phone, isNativeApp, locale, locked]);

  // Silent session cookie bootstrap when opening /pass/[serial] directly with a server-signed bootstrapToken
  useEffect(() => {
    if (!needsBootstrap || !bootstrapPassSerial || !bootstrapToken) return;
    void fetch("/api/wallet/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "bootstrap",
        passSerial: bootstrapPassSerial,
        bootstrapToken,
      }),
    }).catch(() => undefined);
  }, [needsBootstrap, bootstrapPassSerial, bootstrapToken]);

  const handleSelectCard = useCallback((serial: string) => {
    setActiveSerial(serial);
    void triggerNativeHaptic("light");
    if (typeof window !== "undefined" && window.location.pathname === "/wallet") {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("store", serial);
        window.history.replaceState({}, "", url.toString());
      } catch {
        // ignore URL update issues
      }
    }
  }, []);

  const handlePinDefault = useCallback(async (serial: string) => {
    setPinningDefault(true);
    try {
      const res = await fetch("/api/wallet/default", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passSerial: serial }),
      });
      if (res.ok) {
        setIdentity((prev) =>
          prev ? { ...prev, defaultPassSerial: serial } : prev
        );
      }
    } catch (err) {
      console.warn("Could not pin primary card:", err);
    } finally {
      setPinningDefault(false);
    }
  }, []);

  const handleWalletCardAdded = useCallback(
    (newCard: WalletCardEntry) => {
      setCards((prev) => {
        const exists = prev.some(
          (c) => c.customer.passSerial === newCard.customer.passSerial
        );
        if (exists) {
          return prev.map((c) =>
            c.customer.passSerial === newCard.customer.passSerial ? newCard : c
          );
        }
        return [newCard, ...prev];
      });
      setIdentity((prev) =>
        prev && !prev.defaultPassSerial
          ? { ...prev, defaultPassSerial: newCard.customer.passSerial }
          : prev
      );
      handleSelectCard(newCard.customer.passSerial);
    },
    [handleSelectCard]
  );

  const handleCardStamped = useCallback((payload: SelfStampSuccessPayload) => {
    setCards((prev) =>
      prev.map((entry) => {
        if (entry.customer.passSerial !== payload.customer.passSerial) {
          return entry;
        }
        const dedupedTx = entry.transactions.filter(
          (t) => t.id !== payload.transaction.id
        );
        return {
          ...entry,
          customer: {
            ...entry.customer,
            stamps: payload.customer.stamps,
            totalVisits: payload.customer.totalVisits,
            isVip: payload.customer.isVip,
            isActivated: payload.customer.isActivated,
            lastVisitAt: payload.customer.lastVisitAt,
          },
          transactions: [payload.transaction, ...dedupedTx].slice(0, 25),
        };
      })
    );
  }, []);

  const handlePushSynced = useCallback((subscriptionJson: string) => {
    setCards((prev) =>
      prev.map((entry) => ({
        ...entry,
        customer: {
          ...entry.customer,
          pushSubscription: subscriptionJson,
        },
      }))
    );
  }, []);

  const handleLogout = useCallback(async () => {
    await unregisterNativePushTokenFromServer();
    try {
      await fetch("/api/wallet/session", {
        method: "DELETE",
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      // Clear local UI state regardless of transient errors
    }
    setIdentity(null);
    setCards([]);
    setActiveSerial(null);
    setLocked(true);
    setAuthTab("unlock");
  }, []);

  const handleDeleteAccount = useCallback(async () => {
    const res = await fetch("/api/wallet/account", {
      method: "DELETE",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      throw new Error("Delete account failed");
    }
    void triggerNativeHaptic("warning");
    setIdentity(null);
    setCards([]);
    setActiveSerial(null);
    setLocked(true);
    setAuthTab("register");
  }, []);

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);

    const cleanName = regName.trim();
    const normalized = normalizeMoroccanPhone(regPhone);

    if (cleanName.length < 2) {
      setRegError(
        locale === "fr"
          ? "Veuillez saisir votre nom complet"
          : locale === "es"
            ? "Introduce tu nombre completo"
            : "يرجى إدخال الاسم الكامل"
      );
      return;
    }

    if (!isValidMoroccanPhone(normalized)) {
      setRegError(
        locale === "fr"
          ? "Numéro de téléphone marocain invalide"
          : locale === "es"
            ? "Número de teléfono inválido"
            : "يرجى إدخال رقم هاتف مغربي صحيح"
      );
      return;
    }

    if (!scannedStore && !regWithoutQr) {
      setRegError(
        locale === "fr"
          ? "Scannez le QR du commerce ou choisissez « Créer sans QR »."
          : locale === "es"
            ? "Escanea el QR de la tienda o elige « Crear sin QR »."
            : "يرجى مسح رمز QR المتجر أولاً أو اختيار التسجيل بدون رمز."
      );
      return;
    }

    setRegLoading(true);
    try {
      const res = await fetch("/api/wallet/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          name: cleanName,
          phone: normalized,
          storeSlug: scannedStore ? scannedStore.slug : undefined,
          loyaltyType:
            scannedStore?.loyaltyMode === "BOTH"
              ? selectedLoyaltyType
              : undefined,
          lang: locale,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        requiresUnlock?: boolean;
        identity?: CustomerWalletPayload["identity"] | null;
        cards?: WalletCardEntry[];
        error?: string;
      };

      if (res.status === 409 && data.requiresUnlock) {
        setUnlockPhone(formatPhoneInputValue(normalized));
        setUnlockError(
          resolveLocalizedFeedbackText(data.error, locale, {
            ar: "هذا الرقم مسجل مسبقاً. يرجى استخدام تبويب «استرجاع بطاقاتي» لفتح محفظتك.",
            fr: "Ce numéro est déjà inscrit. Utilisez l'onglet Récupération pour ouvrir votre portefeuille.",
            es: "Este número ya está registrado. Usa la pestaña Recuperar para abrir tu cartera.",
          })
        );
        setAuthTab("unlock");
        setRegLoading(false);
        return;
      }

      if (!res.ok || !data.success) {
        setRegError(
          resolveLocalizedFeedbackText(data.error, locale, {
            ar: "تعذر التسجيل حالياً، يرجى المحاولة مجدداً",
            fr: "Inscription impossible pour le moment, veuillez réessayer",
            es: "No se pudo completar el registro ahora, inténtalo de nuevo",
          })
        );
        setRegLoading(false);
        return;
      }

      const nextCards = data.cards || [];
      setIdentity(data.identity || null);
      setCards(nextCards);
      setActiveSerial(
        data.identity?.defaultPassSerial || nextCards[0]?.customer.passSerial || null
      );
      setLocked(false);
      void triggerNativeHaptic("success");
    } catch {
      setRegError(
        locale === "fr"
          ? "Impossible de contacter le serveur, veuillez réessayer"
          : locale === "es"
            ? "No se pudo conectar con el servidor, inténtalo de nuevo"
            : "تعذر الاتصال بالخادم، يرجى المحاولة مجدداً"
      );
    } finally {
      setRegLoading(false);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError(null);

    const normalized = normalizeMoroccanPhone(unlockPhone);
    const cleanPin = unlockPin.replace(/\D/g, "").slice(0, 4);

    if (!isValidMoroccanPhone(normalized)) {
      setUnlockError(
        locale === "fr"
          ? "Numéro de téléphone marocain invalide"
          : locale === "es"
            ? "Número de teléfono inválido"
            : "يرجى إدخال رقم هاتف مغربي صحيح"
      );
      return;
    }

    if (cleanPin.length !== 4) {
      setUnlockError(
        locale === "fr"
          ? "Le code du jour doit contenir 4 chiffres"
          : locale === "es"
            ? "El código del día debe tener 4 dígitos"
            : "كود اليوم يجب أن يتكون من 4 أرقام"
      );
      return;
    }

    setUnlockLoading(true);
    try {
      const res = await fetch("/api/wallet/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          mode: "unlock",
          phone: normalized,
          firstName: unlockFirstName.trim(),
          dailyCode: cleanPin,
          lang: locale,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        identity?: CustomerWalletPayload["identity"] | null;
        cards?: WalletCardEntry[];
        error?: string;
      };

      if (!res.ok || !data.success) {
        setUnlockError(
          resolveLocalizedFeedbackText(data.error, locale, {
            ar: "بيانات الدخول غير صحيحة",
            fr: "Identifiants incorrects",
            es: "Credenciales incorrectas",
          })
        );
        setUnlockLoading(false);
        return;
      }

      const nextCards = data.cards || [];
      setIdentity(data.identity || null);
      setCards(nextCards);
      setActiveSerial(
        data.identity?.defaultPassSerial || nextCards[0]?.customer.passSerial || null
      );
      setLocked(false);
      void triggerNativeHaptic("success");
    } catch {
      setUnlockError(
        locale === "fr"
          ? "Impossible de contacter le serveur, veuillez réessayer"
          : locale === "es"
            ? "No se pudo conectar con el servidor, inténtalo de nuevo"
            : "تعذر الاتصال بالخادم، يرجى المحاولة مجدداً",
      );
    } finally {
      setUnlockLoading(false);
    }
  };

  const isRtl = locale === "ar";

  // 1. WALLET AUTH HUB (Registration + Recovery when no active session cookie)
  if (locked) {
    return (
      <main
        dir={isRtl ? "rtl" : "ltr"}
        lang={locale}
        className="font-apple-wallet min-h-[100dvh] w-full bg-[#EFEAE4] text-[#161514] flex flex-col items-center px-4"
        style={{
          paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)",
        }}
      >
        <div className="w-full max-w-md space-y-3.5 my-auto">
          <CustomerLocaleHeaderShell
            locale={locale}
            onChange={setLocale}
            leading={
              <div className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold shadow-sm border border-[#161514]/10">
                <ShieldCheck className="h-4 w-4 text-[#F85B04] shrink-0" />
                <span className="truncate">
                  {locale === "fr"
                    ? "Walink • Mon Portefeuille"
                    : locale === "es"
                      ? "Walink • Mi Cartera"
                      : "Walink • بطاقاتي"}
                </span>
              </div>
            }
          />

          <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-sm border border-[#161514]/10 space-y-5">
            {/* Switch between New Registration and Recovery */}
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#EFEAE4] p-1">
              <button
                type="button"
                onClick={() => setAuthTab("register")}
                className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  authTab === "register"
                    ? "bg-white text-[#161514] shadow-sm"
                    : "text-[#161514]/65 hover:text-[#161514]"
                }`}
              >
                <UserPlus className="w-3.5 h-3.5 text-[#F85B04]" />
                <span>
                  {locale === "fr"
                    ? "Nouveau compte"
                    : locale === "es"
                      ? "Nuevo registro"
                      : "تسجيل جديد"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setAuthTab("unlock")}
                className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  authTab === "unlock"
                    ? "bg-white text-[#161514] shadow-sm"
                    : "text-[#161514]/65 hover:text-[#161514]"
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-[#F85B04]" />
                <span>
                  {locale === "fr"
                    ? "Récupérer mes cartes"
                    : locale === "es"
                      ? "Recuperar tarjetas"
                      : "استرجاع بطاقاتي"}
                </span>
              </button>
            </div>

            {authTab === "unlock" ? (
              <>
                <div className="text-center space-y-2">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-[#F85B04]/10 text-[#F85B04] flex items-center justify-center">
                    <Lock className="w-6 h-6" />
                  </div>
                  <h1 className="text-xl font-extrabold text-[#161514]">
                    {locale === "fr"
                      ? "Récupérer vos cartes en boutique"
                      : locale === "es"
                        ? "Recuperar tus tarjetas en tienda"
                        : "استرجاع محفظة بطاقاتك"}
                  </h1>
                  <p className="text-xs text-[#161514]/70 leading-relaxed">
                    {locale === "fr"
                      ? "Saisissez votre téléphone et le code du jour (4 chiffres) remis par le caissier en boutique."
                      : locale === "es"
                        ? "Introduce tu teléfono y el código del día (4 dígitos) que te dará el cajero en tienda."
                        : "أدخل رقم هاتفك وكود اليوم (4 أرقام) من الكاشير في أي متجر لاسترجاع جميع بطاقاتك فوراً."}
                  </p>
                </div>

                <form onSubmit={handleUnlockSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallet-unlock-phone"
                      className="block text-xs font-bold text-[#161514]"
                    >
                      {locale === "fr"
                        ? "Téléphone"
                        : locale === "es"
                          ? "Teléfono"
                          : "رقم الهاتف"}
                    </label>
                    <input
                      id="wallet-unlock-phone"
                      type="tel"
                      inputMode="tel"
                      dir="ltr"
                      required
                      maxLength={22}
                      value={unlockPhone}
                      onChange={(e) => {
                        setUnlockPhone(formatPhoneInputValue(e.target.value));
                        if (unlockError) setUnlockError(null);
                      }}
                      placeholder="06XXXXXXXX"
                      className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallet-unlock-name"
                      className="block text-xs font-bold text-[#161514]"
                    >
                      {locale === "fr"
                        ? "Prénom enregistré sur votre carte"
                        : locale === "es"
                          ? "Nombre registrado en tu tarjeta"
                          : "الاسم الأول المسجل في بطاقتك"}
                    </label>
                    <input
                      id="wallet-unlock-name"
                      type="text"
                      autoComplete="given-name"
                      maxLength={80}
                      value={unlockFirstName}
                      onChange={(e) => {
                        setUnlockFirstName(e.target.value);
                        if (unlockError) setUnlockError(null);
                      }}
                      placeholder={
                        locale === "fr"
                          ? "Ex: Karim"
                          : locale === "es"
                            ? "Ej: Karim"
                            : "مثال: كريم"
                      }
                      className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallet-unlock-pin"
                      className="block text-xs font-bold text-[#161514]"
                    >
                      {locale === "fr"
                        ? "Code du jour du caissier (4 chiffres)"
                        : locale === "es"
                          ? "Código del día del cajero (4 dígitos)"
                          : "كود اليوم من الكاشير (4 أرقام)"}
                    </label>
                    <input
                      id="wallet-unlock-pin"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      dir="ltr"
                      required
                      maxLength={4}
                      value={unlockPin}
                      onChange={(e) => {
                        setUnlockPin(e.target.value.replace(/\D/g, "").slice(0, 4));
                        if (unlockError) setUnlockError(null);
                      }}
                      placeholder="••••"
                      className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-center tracking-[0.5em] text-base font-mono text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none tabular-nums"
                    />
                  </div>

                  {unlockError && (
                    <div
                      role="alert"
                      className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-bold text-red-700 flex items-center gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{unlockError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={unlockLoading}
                    className="w-full min-h-[50px] rounded-2xl bg-[#F85B04] hover:bg-[#e05203] text-white font-extrabold text-sm shadow-lg shadow-[#F85B04]/25 disabled:opacity-60 transition cursor-pointer"
                  >
                    {unlockLoading
                      ? locale === "fr"
                        ? "Vérification..."
                        : locale === "es"
                          ? "Verificando..."
                          : "جاري التحقق..."
                      : locale === "fr"
                        ? "Ouvrir mon portefeuille"
                        : locale === "es"
                          ? "Abrir mi cartera"
                          : "فتح محفظتي"}
                  </button>
                </form>
              </>
            ) : (
              <>
                <div className="text-center space-y-2">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-[#F85B04]/10 text-[#F85B04] flex items-center justify-center">
                    <UserPlus className="w-6 h-6" />
                  </div>
                  <h1 className="text-xl font-extrabold text-[#161514]">
                    {locale === "fr"
                      ? "Créer votre portefeuille fidélité"
                      : locale === "es"
                        ? "Crear tu cartera de fidelidad"
                        : "إنشاء محفظة بطاقات جديدة"}
                  </h1>
                  <p className="text-xs text-[#161514]/70 leading-relaxed">
                    {locale === "fr"
                      ? "Entrez votre nom et téléphone, puis scannez le QR de la boutique pour créer votre portefeuille."
                      : locale === "es"
                        ? "Introduce tu nombre y teléfono, luego escanea el QR de la tienda para crear tu cartera."
                        : "أدخل اسمك ورقم هاتفك، ثم امسح رمز QR المتجر للتعرف عليه وإنشاء محفظتك فوراً."}
                  </p>
                </div>

                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallet-reg-name"
                      className="block text-xs font-bold text-[#161514]"
                    >
                      {locale === "fr"
                        ? "Nom complet"
                        : locale === "es"
                          ? "Nombre completo"
                          : "الاسم الكامل"}
                    </label>
                    <input
                      id="wallet-reg-name"
                      type="text"
                      required
                      maxLength={80}
                      value={regName}
                      onChange={(e) => {
                        setRegName(e.target.value);
                        if (regError) setRegError(null);
                      }}
                      placeholder={
                        locale === "fr"
                          ? "Ex: Karim Benali"
                          : locale === "es"
                            ? "Ej: Karim Benali"
                            : "مثال: كريم بناني"
                      }
                      className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="wallet-reg-phone"
                      className="block text-xs font-bold text-[#161514]"
                    >
                      {locale === "fr"
                        ? "Téléphone"
                        : locale === "es"
                          ? "Teléfono"
                          : "رقم الهاتف"}
                    </label>
                    <input
                      id="wallet-reg-phone"
                      type="tel"
                      inputMode="tel"
                      dir="ltr"
                      required
                      maxLength={22}
                      value={regPhone}
                      onChange={(e) => {
                        setRegPhone(formatPhoneInputValue(e.target.value));
                        if (regError) setRegError(null);
                      }}
                      placeholder="06XXXXXXXX"
                      className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-2.5">
                    {scannedStore ? (
                      <div className="rounded-2xl border border-[#F85B04]/30 bg-[#EFEAE4]/45 p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className="w-10 h-10 rounded-xl text-white font-extrabold text-sm flex items-center justify-center shrink-0 shadow-sm"
                              style={{
                                backgroundColor:
                                  scannedStore.primaryColor || "#F85B04",
                              }}
                            >
                              {scannedStore.name.slice(0, 1).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold text-[#161514] truncate flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span className="truncate">{scannedStore.name}</span>
                              </p>
                              <p className="text-xs text-[#161514]/65 flex items-center gap-1 mt-0.5">
                                <MapPin className="w-3 h-3 text-[#F85B04] shrink-0" />
                                <span>{scannedStore.city}</span>
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setScannedStore(null);
                              setRegScannerOpen(true);
                            }}
                            className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-white border border-[#161514]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#161514]/80 hover:text-[#161514] cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>
                              {locale === "fr"
                                ? "Changer"
                                : locale === "es"
                                  ? "Cambiar"
                                  : "تغيير"}
                            </span>
                          </button>
                        </div>

                        <div className="rounded-xl bg-white/85 border border-[#161514]/10 px-3 py-2 text-xs text-[#161514]/80">
                          {scannedStore.loyaltyMode === "CASHBACK"
                            ? scannedStore.cashbackType === "POINTS"
                              ? locale === "fr"
                                ? `Programme de points • Seuil d'échange : ${scannedStore.minCashbackRedeem} pts`
                                : locale === "es"
                                  ? `Programa de puntos • Mínimo canje: ${scannedStore.minCashbackRedeem} pts`
                                  : `نظام النقاط • الحد الأدنى للاستبدال: ${scannedStore.minCashbackRedeem} نقطة`
                              : locale === "fr"
                                ? "Programme Cashback sur vos achats"
                                : locale === "es"
                                  ? "Programa Cashback en tus compras"
                                  : "برنامج كاش باك على مشترياتك"
                            : scannedStore.loyaltyMode === "BOTH"
                              ? locale === "fr"
                                ? `Récompense : ${getLocalizedRewardName(scannedStore.rewardName, locale)}`
                                : locale === "es"
                                  ? `Recompensa: ${getLocalizedRewardName(scannedStore.rewardName, locale)}`
                                  : `المكافأة: ${getLocalizedRewardName(scannedStore.rewardName, locale)}`
                              : locale === "fr"
                                ? `Carte à tampons • Cadeau : ${getLocalizedRewardName(scannedStore.rewardName, locale)}`
                                : locale === "es"
                                  ? `Tarjeta de sellos • Regalo: ${getLocalizedRewardName(scannedStore.rewardName, locale)}`
                                  : `بطاقة الأختام • الهدية: ${getLocalizedRewardName(scannedStore.rewardName, locale)}`}
                        </div>

                        {scannedStore.loyaltyMode === "BOTH" && (
                          <div className="space-y-1.5 pt-1">
                            <p className="text-[11px] font-bold text-[#161514]/75">
                              {locale === "fr"
                                ? "Choisissez votre programme :"
                                : locale === "es"
                                  ? "Elige tu programa:"
                                  : "اختر نظام البطاقة:"}
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedLoyaltyType("STAMPS")}
                                className={`min-h-[42px] rounded-xl px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                                  selectedLoyaltyType === "STAMPS"
                                    ? "bg-[#F85B04] text-white border-[#F85B04] shadow-sm"
                                    : "bg-white text-[#161514]/80 border-[#161514]/15"
                                }`}
                              >
                                <Gift className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {locale === "fr"
                                    ? "Tampons"
                                    : locale === "es"
                                      ? "Sellos"
                                      : "الأختام"}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedLoyaltyType("CASHBACK")}
                                className={`min-h-[42px] rounded-xl px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
                                  selectedLoyaltyType === "CASHBACK"
                                    ? "bg-[#F85B04] text-white border-[#F85B04] shadow-sm"
                                    : "bg-white text-[#161514]/80 border-[#161514]/15"
                                }`}
                              >
                                <Coins className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {scannedStore.cashbackType === "POINTS"
                                    ? locale === "fr"
                                      ? "Points"
                                      : locale === "es"
                                        ? "Puntos"
                                        : "النقاط"
                                    : "Cashback"}
                                </span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-[#F85B04]/40 bg-[#EFEAE4]/40 p-3.5 space-y-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setRegWithoutQr(false);
                            setRegError(null);
                            setRegScannerOpen(true);
                          }}
                          className="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white font-extrabold text-sm shadow-md shadow-[#F85B04]/25 flex items-center justify-center gap-2 transition cursor-pointer"
                        >
                          <Camera className="w-5 h-5 shrink-0" />
                          <span>
                            {locale === "fr"
                              ? "Ouvrir la caméra pour scanner le QR"
                              : locale === "es"
                                ? "Abrir cámara para escanear QR"
                                : "فتح الكاميرا لمسح QR المتجر"}
                          </span>
                        </button>

                        {regWithoutQr ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-white border border-emerald-200 px-3 py-2 text-[11px] font-bold text-emerald-800">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>
                                {locale === "fr"
                                  ? "Portefeuille créé sans QR (vous scannerez plus tard)."
                                  : locale === "es"
                                    ? "Cartera lista sin QR (podrás escanear luego)."
                                    : "تم التجهيز بدون QR — يمكنك مسح أي متجر لاحقاً."}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setRegWithoutQr(false)}
                              className="text-[#161514]/60 underline shrink-0 cursor-pointer"
                            >
                              {locale === "fr" ? "Annuler" : locale === "es" ? "Quitar" : "تراجع"}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRegWithoutQr(true);
                              setRegError(null);
                            }}
                            className="w-full py-1.5 text-center text-[11px] font-bold text-[#161514]/65 hover:text-[#161514] underline underline-offset-2 cursor-pointer"
                          >
                            {locale === "fr"
                              ? "Pas de QR sous la main — créer sans QR pour l'instant"
                              : locale === "es"
                                ? "Sin QR ahora — crear sin QR por ahora"
                                : "ليس أمامي رمز QR الآن — أنشئ المحفظة وسأمسح لاحقاً"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {regError && (
                    <div
                      role="alert"
                      className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-bold text-red-700 flex items-center gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{regError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={regLoading || (!scannedStore && !regWithoutQr)}
                    className="w-full min-h-[50px] rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white font-extrabold text-sm shadow-lg disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    {regLoading
                      ? locale === "fr"
                        ? "Création..."
                        : locale === "es"
                          ? "Creando..."
                          : "جاري الإنشاء..."
                      : locale === "fr"
                        ? "Créer mon portefeuille"
                        : locale === "es"
                          ? "Crear mi cartera"
                          : "إنشاء المحفظة الآن"}
                  </button>
                </form>
              </>
            )}

            <div className="pt-2 border-t border-[#161514]/10 flex items-center justify-center gap-4 text-[11px] text-[#161514]/60">
              <a
                href={`https://walink.ma/privacy?lang=${locale}`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#161514]"
              >
                {locale === "fr"
                  ? "Politique de confidentialité"
                  : locale === "es"
                    ? "Política de privacidad"
                    : "سياسة الخصوصية"}
              </a>
              <a
                href={`https://walink.ma/support?lang=${locale}`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#161514]"
              >
                {locale === "fr"
                  ? "Assistance"
                  : locale === "es"
                    ? "Soporte"
                    : "الدعم والمساعدة"}
              </a>
            </div>
          </section>
        </div>

        <CustomerQrScannerModal
          isOpen={regScannerOpen}
          onClose={() => setRegScannerOpen(false)}
          locale={locale}
          walletCards={[]}
          onStampSuccess={handleCardStamped}
          onStoreDiscovered={(store) => {
            setScannedStore(store);
            setSelectedLoyaltyType(
              store.loyaltyMode === "CASHBACK" ? "CASHBACK" : "STAMPS"
            );
            setRegWithoutQr(false);
            setRegError(null);
          }}
        />
      </main>
    );
  }

  // 2. ZERO-CARDS WELCOME STATE (Newly invited friend who hasn't scanned any store yet)
  if (cards.length === 0) {
    const inviteUrl = identity?.referralCode
      ? getInviteUrl(identity.referralCode)
      : "";

    return (
      <main
        dir={isRtl ? "rtl" : "ltr"}
        lang={locale}
        className="font-apple-wallet min-h-[100dvh] w-full max-w-[430px] mx-auto bg-[#EFEAE4] text-[#161514] flex flex-col justify-between px-4 border-x border-[#161514]/10"
        style={{
          paddingTop: "calc(env(safe-area-inset-top, 0px) + 14px)",
          paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 112px)",
        }}
      >
        <div className="space-y-3.5">
          <CustomerLocaleHeaderShell
            locale={locale}
            onChange={setLocale}
            leading={
              <div className="inline-flex max-w-full items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold shadow-sm border border-[#161514]/10">
                <Sparkles className="h-4 w-4 text-[#F85B04] shrink-0" />
                <span className="truncate">
                  {identity?.name
                    ? `${identity.name} • ${locale === "fr" ? "Mes cartes" : locale === "es" ? "Mis tarjetas" : "بطاقاتي"}`
                    : locale === "fr"
                      ? "Mes cartes • Walink"
                      : locale === "es"
                        ? "Mis tarjetas • Walink"
                        : "بطاقاتي • Walink"}
                </span>
              </div>
            }
          />

          <section className="rounded-3xl bg-white p-6 shadow-sm border border-[#161514]/10 text-center space-y-5">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-[#F85B04]/10 text-[#F85B04] flex items-center justify-center">
              <Camera className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-extrabold text-[#161514]">
                {locale === "fr"
                  ? "Votre portefeuille est prêt !"
                  : locale === "es"
                    ? "¡Tu cartera está lista!"
                    : "🎉 محفظتك جاهزة الآن!"}
              </h1>
              <p className="text-sm text-[#161514]/70 leading-relaxed">
                {locale === "fr"
                  ? "Scannez le code QR d'un commerce participant pour ajouter automatiquement votre première carte fidélité sans rien saisir."
                  : locale === "es"
                    ? "Escanea el QR de cualquier tienda participante para añadir tu primera tarjeta al instante sin escribir nada."
                    : "امسح QR أي متجر مشترك لإضافة بطاقتك الأولى تلقائياً وبضغطة واحدة بدون إعادة التسجيل."}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setEmptyScannerOpen(true)}
              className="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white font-extrabold text-sm shadow-lg shadow-[#F85B04]/25 flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Camera className="w-5 h-5" />
              <span>
                {locale === "fr"
                  ? "Scanner le QR d'un commerce"
                  : locale === "es"
                    ? "Escanear QR de una tienda"
                    : "📷 امسح QR أي متجر لإضافة بطاقتك الأولى"}
              </span>
            </button>
          </section>

          {/* Home Screen Install Helper (Browser only; never shown inside native iOS/Android apps) */}
          {!isNativeApp && !isStandaloneMode && (
            <section className="rounded-2xl bg-white p-4 border border-[#161514]/10 shadow-sm space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#161514]">
                <Smartphone className="w-4 h-4 text-[#F85B04]" />
                <span>
                  {locale === "fr"
                    ? "Ajouter l'app sur votre écran d'accueil"
                    : locale === "es"
                      ? "Instalar app en pantalla de inicio"
                      : "تثبيت المحفظة كتطبيق على الشاشة الرئيسية"}
                </span>
              </div>
              {deferredInstallPrompt ? (
                <button
                  type="button"
                  onClick={() => {
                    void deferredInstallPrompt.prompt();
                    setDeferredInstallPrompt(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-[#161514] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {locale === "fr"
                      ? "Installer maintenant"
                      : locale === "es"
                        ? "Instalar ahora"
                        : "تثبيت التطبيق الآن"}
                  </span>
                </button>
              ) : isIosDevice ? (
                <p className="text-xs text-[#161514]/70 leading-relaxed">
                  {locale === "fr"
                    ? "Sur Safari, appuyez sur Partager puis « Sur l'écran d'accueil »."
                    : locale === "es"
                      ? "En Safari, pulsa Compartir y « Añadir a pantalla de inicio »."
                      : "في Safari اضغط على زر المشاركة (Share) ثم « إضافة إلى الشاشة الرئيسية »."}
                </p>
              ) : null}
            </section>
          )}

          {/* Universal Referral Code Share */}
          {inviteUrl && (
            <section className="rounded-2xl bg-white p-4 border border-[#161514]/10 shadow-sm space-y-2.5">
              <p className="text-xs font-bold text-[#161514] flex items-center gap-1.5">
                <Share2 className="w-4 h-4 text-[#F85B04]" />
                <span>
                  {locale === "fr"
                    ? "Votre lien d'invitation universel"
                    : locale === "es"
                      ? "Tu enlace de invitación universal"
                      : "رابط الدعوة الشامل الخاص بك"}
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(inviteUrl);
                    setCopiedInvite(true);
                    setTimeout(() => setCopiedInvite(false), 2000);
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] px-3 text-xs font-bold text-[#161514] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedInvite ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      <span>{locale === "fr" ? "Copié !" : locale === "es" ? "¡Copiado!" : "تم النسخ!"}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>{locale === "fr" ? "Copier le lien d'invitation" : locale === "es" ? "Copiar enlace de invitación" : "نسخ رابط الدعوة"}</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          )}
          {/* Account Controls (Logout & Permanent Account Deletion for Apple/Google compliance) */}
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleLogout}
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
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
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
          </div>
        </div>

        <nav
          aria-label={locale === "fr" ? "Barre de navigation rapide" : locale === "es" ? "Barra de navegación rápida" : "شريط التنقل السريع"}
          className="fixed bottom-0 left-0 right-0 z-40 max-w-[430px] mx-auto bg-white/95 backdrop-blur-md border-t border-[#161514]/10 px-4 py-2"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 8px)" }}
        >
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setEmptyScannerOpen(true)}
              className="min-h-[48px] px-6 rounded-full bg-gradient-to-r from-[#F9742A] to-[#F85B04] text-white text-xs font-extrabold shadow-md flex items-center gap-2 cursor-pointer"
            >
              <Camera className="w-5 h-5" />
              <span>{locale === "fr" ? "Scanner un QR pour ajouter une carte" : locale === "es" ? "Escanear QR para añadir tarjeta" : "مسح QR لإضافة بطاقة"}</span>
            </button>
          </div>
        </nav>

        <CustomerQrScannerModal
          isOpen={emptyScannerOpen}
          onClose={() => setEmptyScannerOpen(false)}
          locale={locale}
          walletCards={[]}
          onStampSuccess={handleCardStamped}
          onWalletCardAdded={handleWalletCardAdded}
          onSelectExistingCard={handleSelectCard}
        />

        {deleteConfirmOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-delete-account-title"
            className="fixed inset-0 z-50 flex items-center justify-center px-4"
            style={{
              paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)",
              paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
            }}
          >
            <button
              type="button"
              aria-label={locale === "fr" ? "Fermer" : locale === "es" ? "Cerrar" : "إغلاق"}
              onClick={() => !deletingAccount && setDeleteConfirmOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm cursor-default"
            />
            <div
              dir={isRtl ? "rtl" : "ltr"}
              className="relative z-10 w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-[#161514]/10 space-y-4 text-[#161514]"
            >
              <div className="flex items-center gap-2.5 text-red-700">
                <Trash2 className="w-5 h-5 shrink-0" />
                <h2 id="wallet-delete-account-title" className="text-base font-extrabold">
                  {locale === "fr"
                    ? "Supprimer définitivement le compte ?"
                    : locale === "es"
                      ? "¿Eliminar tu cuenta permanentemente?"
                      : "هل تريد حذف حسابك نهائياً؟"}
                </h2>
              </div>
              <p className="text-xs text-[#161514]/75 leading-relaxed">
                {locale === "fr"
                  ? "Votre portefeuille et toutes vos données associées seront supprimés définitivement."
                  : locale === "es"
                    ? "Tu cartera y todos los datos asociados se eliminarán permanentemente."
                    : "سيتم حذف محفظتك وبياناتها بشكل نهائي لا يمكن التراجع عنه."}
              </p>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setDeleteConfirmOpen(false)}
                  className="flex-1 min-h-[44px] rounded-2xl bg-[#EFEAE4] text-[#161514] text-xs font-bold cursor-pointer"
                >
                  {locale === "fr" ? "Annuler" : locale === "es" ? "Cancelar" : "إلغاء"}
                </button>
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={async () => {
                    setDeletingAccount(true);
                    try {
                      await handleDeleteAccount();
                      setDeleteConfirmOpen(false);
                    } finally {
                      setDeletingAccount(false);
                    }
                  }}
                  className="flex-1 min-h-[44px] rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer"
                >
                  {deletingAccount
                    ? locale === "fr"
                      ? "Suppression..."
                      : locale === "es"
                        ? "Eliminando..."
                        : "جاري الحذف..."
                    : locale === "fr"
                      ? "Confirmer"
                      : locale === "es"
                        ? "Confirmar"
                        : "تأكيد الحذف"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    );
  }

  // 3. POPULATED MULTI-STORE WALLET
  const activeCard =
    cards.find((c) => c.customer.passSerial === activeSerial) || cards[0];

  return (
    <CustomerPassHubClient
      key={activeCard.customer.passSerial}
      initialCustomer={activeCard.customer}
      initialMerchant={activeCard.merchant}
      initialTransactions={activeCard.transactions}
      initialCampaign={activeCard.latestCampaign}
      initialNotifications={activeCard.notifications}
      walletContext={{
        identity,
        cards,
        defaultPassSerial: identity?.defaultPassSerial ?? null,
        pinningDefault,
        locale,
        navTab: activeNavTab,
        onNavTabChange: setActiveNavTab,
        onLocaleChange: handleLocaleChange,
        onSelectCard: handleSelectCard,
        onPinDefault: handlePinDefault,
        onWalletCardAdded: handleWalletCardAdded,
        onCardStamped: handleCardStamped,
        onPushSynced: handlePushSynced,
        onLogout: handleLogout,
        onDeleteAccount: handleDeleteAccount,
      }}
    />
  );
}
