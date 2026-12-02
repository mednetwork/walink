"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Camera,
  Lock,
  Sparkles,
  Smartphone,
  Globe,
  ShieldCheck,
  AlertCircle,
  Share2,
  Check,
  Copy,
  Download,
} from "lucide-react";
import type { CustomerWalletPayload, WalletCardEntry } from "@/lib/customer-session";
import type { SelfStampSuccessPayload } from "@/components/CustomerQrScannerModal";
import CustomerQrScannerModal from "@/components/CustomerQrScannerModal";
import CustomerPassHubClient from "@/components/CustomerPassHubClient";
import {
  formatPhoneInputValue,
  isValidMoroccanPhone,
  normalizeMoroccanPhone,
} from "@/lib/utils";
import { Locale } from "@/lib/i18n/translations";
import { detectPhoneLocale } from "@/lib/i18n/context";
import { getInviteUrl } from "@/lib/urls";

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
}

export default function MultiStoreWalletShell({
  initialIdentity,
  initialCards,
  initialActiveSerial = null,
  needsUnlock = false,
  needsBootstrap = false,
  bootstrapPassSerial = null,
  bootstrapToken = null,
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
  const [pinningDefault, setPinningDefault] = useState(false);

  // Unlock state
  const [locale, setLocaleState] = useState<Locale>("ar");

  const handleLocaleChange = (nextLocale: Locale): void => {
    setLocaleState(nextLocale);
    if (typeof window !== "undefined") {
      localStorage.setItem("walink_customer_locale", nextLocale);
      const url = new URL(window.location.href);
      url.searchParams.set("lang", nextLocale);
      window.history.replaceState({}, "", url.toString());
    }
    if (typeof document !== "undefined") {
      document.documentElement.lang = nextLocale;
      document.documentElement.dir = nextLocale === "ar" ? "rtl" : "ltr";
    }
  };

  const setLocale = handleLocaleChange;

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale]);
  const [unlockPhone, setUnlockPhone] = useState("");
  const [unlockPin, setUnlockPin] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockLoading, setUnlockLoading] = useState(false);

  // Empty wallet state
  const [emptyScannerOpen, setEmptyScannerOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIosDevice, setIsIosDevice] = useState(false);
  const [isStandaloneMode, setIsStandaloneMode] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get("lang") as Locale | null;
    if (urlLang === "ar" || urlLang === "fr" || urlLang === "es") {
      setLocaleState(urlLang);
    } else {
      const stored = localStorage.getItem("walink_customer_locale") as Locale | null;
      if (stored === "ar" || stored === "fr" || stored === "es") {
        setLocaleState(stored);
      } else {
        setLocaleState(detectPhoneLocale("fr"));
      }
    }

    const ua = navigator.userAgent || "";
    setIsIosDevice(/iPad|iPhone|iPod/i.test(ua));
    setIsStandaloneMode(
      window.matchMedia?.("(display-mode: standalone)").matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    );

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/api/sw", { scope: "/", updateViaCache: "none" })
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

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
          data.error ||
            (locale === "fr"
              ? "Identifiants incorrects"
              : locale === "es"
                ? "Credenciales incorrectas"
                : "بيانات الدخول غير صحيحة"),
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

  // 1. WALLET UNLOCK SCREEN (No active cookie)
  if (locked) {
    return (
      <main
        dir={isRtl ? "rtl" : "ltr"}
        lang={locale}
        className="min-h-[100dvh] w-full bg-[#EFEAE4] text-[#161514] flex flex-col items-center justify-center px-4 py-8"
      >
        <div className="w-full max-w-md space-y-4">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold shadow-sm border border-[#161514]/10">
              <ShieldCheck className="h-4 w-4 text-[#F85B04]" />
              <span>
                {locale === "fr"
                  ? "Mon Portefeuille"
                  : locale === "es"
                    ? "Mi Cartera"
                    : "بطاقاتي • فتح المحفظة"}
              </span>
            </div>

            <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-sm border border-[#161514]/10">
              <Globe className="h-3.5 w-3.5 text-[#161514]/60 ms-1" />
              {(["ar", "fr", "es"] as Locale[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLocale(l)}
                  className={`min-h-[32px] px-2.5 rounded-full text-xs font-bold uppercase ${
                    locale === l
                      ? "bg-[#161514] text-white"
                      : "text-[#161514]/70"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>

          <section className="rounded-3xl bg-white p-6 shadow-sm border border-[#161514]/10 space-y-5">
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
                  ? "Saisissez votre téléphone puis demandez le code du jour (4 chiffres) au caissier d'un de vos magasins pour ouvrir toutes vos cartes."
                  : locale === "es"
                    ? "Introduce tu teléfono y pide el código del día (4 dígitos) al cajero de cualquiera de tus tiendas para abrir todas tus tarjetas."
                    : "أدخل رقم هاتفك ثم اطلب كود اليوم (4 أرقام) من الكاشير داخل أي متجر مشترك لفتح جميع بطاقاتك فوراً."}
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
                  htmlFor="wallet-unlock-pin"
                  className="block text-xs font-bold text-[#161514]"
                >
                  {locale === "fr"
                    ? "Code du jour du caissier (4 chiffres)"
                    : locale === "es"
                      ? "Código del día en caja (4 dígitos)"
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
          </section>
        </div>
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
        className="min-h-[100dvh] w-full max-w-[430px] mx-auto bg-[#EFEAE4] text-[#161514] flex flex-col justify-between p-4 pb-28 border-x border-[#161514]/10"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold shadow-sm border border-[#161514]/10">
              <Sparkles className="h-4 w-4 text-[#F85B04]" />
              <span>
                {identity?.name
  ? `${identity.name} • ${locale === "fr" ? "Mes cartes" : locale === "es" ? "Mis tarjetas" : "بطاقاتي"}`
  : locale === "fr"
    ? "Mes cartes • Walink"
    : locale === "es"
      ? "Mis tarjetas • Walink"
      : "بطاقاتي • Walink"}
              </span>
            </div>

            <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-sm border border-[#161514]/10">
              {(["ar", "fr", "es"] as Locale[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLocale(l)}
                  className={`min-h-[30px] px-2.5 rounded-full text-[11px] font-bold uppercase ${
                    locale === l
                      ? "bg-[#161514] text-white"
                      : "text-[#161514]/70"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>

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

          {/* Home Screen Install Helper */}
          {!isStandaloneMode && (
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
        onLocaleChange: handleLocaleChange,
        onSelectCard: handleSelectCard,
        onPinDefault: handlePinDefault,
        onWalletCardAdded: handleWalletCardAdded,
        onCardStamped: handleCardStamped,
        onPushSynced: handlePushSynced,
      }}
    />
  );
}
