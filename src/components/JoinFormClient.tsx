"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Smartphone,
  Gift,
  Coins,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Lock,
  ShieldCheck,
  KeyRound,
  X,
  QrCode,
  Sparkles,
  ExternalLink,
} from "lucide-react";
import WalletPassPreview, { getMerchantLucideIcon } from "@/components/WalletPassPreview";
import { formatCashbackRateDisplay, normalizeCashbackType } from "@/lib/cashback";
import {
  formatPhoneInputValue,
  isValidMoroccanPhone,
  normalizeMoroccanPhone,
} from "@/lib/utils";
import { Locale, translations } from "@/lib/i18n/translations";
import { detectPhoneLocale } from "@/lib/i18n/context";
import { getWalletUrl } from "@/lib/urls";

interface JoinFormMerchant {
  name: string;
  slug: string;
  niche: string;
  city: string;
  logoIcon: string;
  primaryColor: string;
  bgGradient: string;
  stampsRequired: number;
  rewardName: string;
  customerPrefix: string;
  loyaltyMode?: string; // STAMPS, CASHBACK, BOTH
  cashbackType?: string;
  cashbackRate?: number;
  welcomeCashback?: number;
  pointsConversionPoints?: number;
  pointsConversionAmount?: number;
  currency?: string;
  stampMethod?: string;
  selfStampCooldownHours?: number;
}

interface SessionCustomerContext {
  phone: string;
  name: string;
  existingPassSerial: string | null;
  lockedLoyaltyType: "STAMPS" | "CASHBACK" | null;
}

interface JoinFormClientProps {
  merchant: JoinFormMerchant;
  joinStampProof?: string;
  sessionCustomer?: SessionCustomerContext | null;
}

type UnifiedQrFlowStage =
  | "entry"
  | "self_stamp"
  | "stamped_result";

const JOIN_PHONE_STORAGE_PREFIX = "walink_joined_phone_";
const LEGACY_STAMP_PHONE_PREFIX = "walink_selfstamp_phone_";

export default function JoinFormClient({
  merchant,
  joinStampProof = "",
  sessionCustomer = null,
}: JoinFormClientProps) {
  const isCustomerQrMode = merchant.stampMethod === "CUSTOMER_QR";
  const [sessionActive, setSessionActive] = useState(Boolean(sessionCustomer?.phone));
  const MerchantLogoIcon = getMerchantLucideIcon(merchant.logoIcon || merchant.niche);

  // Mode B: Detect phone OS language on mount & sync with localStorage/URL
  const [locale, setLocale] = useState<Locale>("ar");

  useEffect(() => {
    let initialLocale: Locale = "ar";
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const urlLang = params.get("lang") as Locale | null;
      if (urlLang && (urlLang === "ar" || urlLang === "fr" || urlLang === "es")) {
        initialLocale = urlLang;
      } else {
        const stored = localStorage.getItem("walink_customer_locale") as Locale | null;
        if (stored && (stored === "ar" || stored === "fr" || stored === "es")) {
          initialLocale = stored;
        } else {
          initialLocale = detectPhoneLocale("fr");
        }
      }
      try {
        localStorage.setItem("walink_customer_locale", initialLocale);
      } catch (err) {
        console.warn("localStorage locale save error:", err);
      }
    }
    setLocale(initialLocale);
  }, []);

  const changeLocale = (newLocale: Locale) => {
    setLocale(newLocale);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("walink_customer_locale", newLocale);
      } catch (err) {
        console.warn("localStorage locale save error:", err);
      }
    }
  };

  const t = translations[locale] || translations.ar;
  const isRTL = locale === "ar";

  const loyaltyMode = merchant.loyaltyMode || "BOTH";
  const defaultType: "STAMPS" | "CASHBACK" =
    loyaltyMode === "CASHBACK" ? "CASHBACK" : "STAMPS";

  const [selectedLoyaltyType, setSelectedLoyaltyType] =
    useState<"STAMPS" | "CASHBACK">(defaultType);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [customPin, setCustomPin] = useState("");
  const [showPinInput, setShowPinInput] = useState(false);
  const [refCode, setRefCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Security Recovery PIN Modal State
  const [pinModal, setPinModal] = useState<{
    isOpen: boolean;
    maskedName?: string;
    maskedPhone?: string;
    attemptsRemaining: number;
    locked?: boolean;
    minsRemaining?: number;
    errorMsg?: string | null;
  }>({
    isOpen: false,
    attemptsRemaining: 5,
  });
  const [pinCode, setPinCode] = useState("");
  const [verifyingPin, setVerifyingPin] = useState(false);

  // Unified Single-QR Smart Flow State (CUSTOMER_QR stores)
  const [qrStage, setQrStage] = useState<UnifiedQrFlowStage>("entry");
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [verifiedNewPhone, setVerifiedNewPhone] = useState<string | null>(null);
  const [nameHighlightPrompt, setNameHighlightPrompt] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [lookupInfo, setLookupInfo] = useState<{
    maskedName?: string;
    maskedPhone?: string;
    loyaltyType?: "STAMPS" | "CASHBACK";
    canSelfStamp?: boolean;
  } | null>(null);
  const [dailyCode, setDailyCode] = useState("");
  const [stampSubmitting, setStampSubmitting] = useState(false);
  const [stampOutcome, setStampOutcome] = useState<{
    kind: "STAMPED" | "COOLDOWN_ACTIVE" | "REWARD_ALREADY_READY" | "CASHBACK_REQUIRES_CASHIER" | "ERROR";
    message: string;
    passSerial?: string;
    customerName?: string;
    stamps?: number;
    stampsRequired?: number;
    isRewardUnlocked?: boolean;
  } | null>(null);

  const savePhoneToStorage = useCallback(
    (normalized: string) => {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(`${JOIN_PHONE_STORAGE_PREFIX}${merchant.slug}`, normalized);
        window.localStorage.setItem(`${LEGACY_STAMP_PHONE_PREFIX}${merchant.slug}`, normalized);
      } catch {
        // ignore storage errors
      }
    },
    [merchant.slug]
  );

  const clearStoredPhone = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(`${JOIN_PHONE_STORAGE_PREFIX}${merchant.slug}`);
      window.localStorage.removeItem(`${LEGACY_STAMP_PHONE_PREFIX}${merchant.slug}`);
    } catch {
      // ignore storage errors
    }
  }, [merchant.slug]);

  const performPhoneLookup = useCallback(
    async (
      normalizedPhone: string,
      activeLocale: Locale,
      silent = false
    ): Promise<"EXISTS_SELF_STAMP" | "EXISTS_PIN" | "NOT_FOUND" | "ERROR"> => {
      if (!silent) {
        setCheckingPhone(true);
        setError(null);
        setStampOutcome(null);
      }
      try {
        const res = await fetch(`/api/join/${encodeURIComponent(merchant.slug)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            mode: "lookup",
            phone: normalizedPhone,
            lang: activeLocale,
          }),
        });
        const data = (await res.json()) as {
          exists?: boolean;
          loyaltyType?: "STAMPS" | "CASHBACK";
          maskedName?: string;
          maskedPhone?: string;
          canSelfStamp?: boolean;
          error?: string;
        };

        if (!res.ok) {
          if (!silent) {
            setError(data.error || "تعذر التحقق من رقم الهاتف");
          }
          return "ERROR";
        }

        if (data.exists) {
          savePhoneToStorage(normalizedPhone);
          setVerifiedNewPhone(null);
          setNameHighlightPrompt(false);
          setLookupInfo({
            maskedName: data.maskedName,
            maskedPhone: data.maskedPhone,
            loyaltyType: data.loyaltyType,
            canSelfStamp: Boolean(data.canSelfStamp),
          });
          if (data.canSelfStamp) {
            setQrStage("self_stamp");
            setDailyCode("");
            return "EXISTS_SELF_STAMP";
          }
          // Cashback card or non-self-stamp -> offer PIN recovery
          setPinModal({
            isOpen: true,
            maskedName: data.maskedName,
            maskedPhone: data.maskedPhone,
            attemptsRemaining: 5,
            locked: false,
            errorMsg: null,
          });
          return "EXISTS_PIN";
        }

        setLookupInfo(null);
        if (!silent) {
          setVerifiedNewPhone(normalizedPhone);
        }
        return "NOT_FOUND";
      } catch {
        if (!silent) {
          setError(
            activeLocale === "fr"
              ? "Erreur de connexion, veuillez réessayer."
              : activeLocale === "es"
                ? "Error de conexión, inténtalo de nuevo."
                : "تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى."
          );
        }
        return "ERROR";
      } finally {
        if (!silent) {
          setCheckingPhone(false);
        }
      }
    },
    [merchant.slug, savePhoneToStorage]
  );

  const hasAutoCheckedPhoneRef = useRef(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const r = params.get("ref");
      if (r && /^\d{4}$/.test(r.trim())) {
        setRefCode(r.trim());
      }

      if (sessionCustomer?.phone && !hasAutoCheckedPhoneRef.current) {
        hasAutoCheckedPhoneRef.current = true;
        const normalizedSessionPhone = normalizeMoroccanPhone(sessionCustomer.phone);
        if (normalizedSessionPhone) {
          setPhone(formatPhoneInputValue(normalizedSessionPhone));
        }
        if (sessionCustomer.name) {
          setName(sessionCustomer.name);
        }
        if (sessionCustomer.lockedLoyaltyType) {
          setSelectedLoyaltyType(sessionCustomer.lockedLoyaltyType);
        }
        if (isCustomerQrMode && sessionCustomer.existingPassSerial) {
          void performPhoneLookup(
            normalizedSessionPhone,
            detectPhoneLocale("fr"),
            true
          );
        }
      } else if (isCustomerQrMode && !hasAutoCheckedPhoneRef.current) {
        hasAutoCheckedPhoneRef.current = true;
        try {
          const saved =
            window.localStorage.getItem(`${JOIN_PHONE_STORAGE_PREFIX}${merchant.slug}`) ||
            window.localStorage.getItem(`${LEGACY_STAMP_PHONE_PREFIX}${merchant.slug}`);
          if (saved) {
            const normalizedSaved = normalizeMoroccanPhone(saved);
            if (isValidMoroccanPhone(normalizedSaved)) {
              setPhone(formatPhoneInputValue(normalizedSaved));
              void performPhoneLookup(normalizedSaved, detectPhoneLocale("fr"), true);
            }
          }
        } catch {
          // ignore storage errors
        }
      }
    }
  }, [isCustomerQrMode, merchant.slug, performPhoneLookup]);

  const handleSelfStampSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setStampOutcome(null);
    setError(null);

    const normalizedPhone = normalizeMoroccanPhone(phone);
    if (!isValidMoroccanPhone(normalizedPhone)) {
      setError(
        locale === "ar"
          ? "رقم الهاتف غير صحيح"
          : locale === "fr"
            ? "Numéro de téléphone invalide"
            : "Número de teléfono no válido"
      );
      return;
    }

    const cleanCode = dailyCode.replace(/\D/g, "").slice(0, 4);
    if (!/^\d{4}$/.test(cleanCode)) {
      setError(
        locale === "ar"
          ? "يرجى إدخال كود اليوم المكون من 4 أرقام"
          : locale === "fr"
            ? "Veuillez saisir le code du jour à 4 chiffres"
            : "Introduce el código del día de 4 dígitos"
      );
      return;
    }

    setStampSubmitting(true);
    try {
      const res = await fetch(`/api/stamp/${encodeURIComponent(merchant.slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          joinProof: joinStampProof,
          phone: normalizedPhone,
          code: cleanCode,
          lang: locale,
        }),
      });

      const data = (await res.json()) as {
        success?: boolean;
        errorCode?: string;
        message?: string;
        error?: string;
        passSerial?: string;
        isRewardUnlocked?: boolean;
        customer?: {
          name: string;
          passSerial: string;
          stamps: number;
          stampsRequired: number;
        };
      };

      if (res.ok && data.success && data.customer) {
        savePhoneToStorage(normalizedPhone);
        setDailyCode("");
        setStampOutcome({
          kind: "STAMPED",
          message: data.message || "تمت إضافة الطابع بنجاح!",
          customerName: data.customer.name,
          passSerial: data.customer.passSerial,
          stamps: data.customer.stamps,
          stampsRequired: data.customer.stampsRequired,
          isRewardUnlocked: Boolean(data.isRewardUnlocked),
        });
        setQrStage("stamped_result");
        return;
      }

      if (data.errorCode === "CUSTOMER_NOT_FOUND") {
        clearStoredPhone();
        setLookupInfo(null);
        setQrStage("entry");
        setNameHighlightPrompt(true);
        setError(
          locale === "fr"
            ? "Numéro non inscrit : saisissez votre nom complet ci-dessus pour créer votre carte."
            : locale === "es"
              ? "Número no registrado: introduce tu nombre completo arriba para crear tu tarjeta."
              : "هذا الرقم غير مسجل بعد — يرجى كتابة اسمك الكامل لإنشاء بطاقتك الآن."
        );
        return;
      }

      if (
        data.errorCode === "COOLDOWN_ACTIVE" ||
        data.errorCode === "REWARD_ALREADY_READY" ||
        data.errorCode === "CASHBACK_REQUIRES_CASHIER"
      ) {
        setStampOutcome({
          kind: data.errorCode,
          message: data.message || data.error || "يرجى عرض البطاقة على الكاشير",
          passSerial: data.passSerial,
          stamps: data.customer?.stamps,
          stampsRequired: data.customer?.stampsRequired,
        });
        setQrStage("stamped_result");
        return;
      }

      setError(
        data.message ||
          data.error ||
          (locale === "fr"
            ? "Code du jour incorrect"
            : locale === "es"
              ? "Código del día incorrecto"
              : "كود اليوم غير صحيح، يرجى التأكد من الكاشير.")
      );
    } catch {
      setError(
        locale === "fr"
          ? "Erreur de connexion, veuillez réessayer."
          : locale === "es"
            ? "Error de conexión, inténtalo de nuevo."
            : "تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى."
      );
    } finally {
      setStampSubmitting(false);
    }
  };

  const isCashback = selectedLoyaltyType === "CASHBACK";
  const cashbackType = normalizeCashbackType(merchant.cashbackType);
  const cashbackRate = merchant.cashbackRate || (cashbackType === "POINTS" ? 2 : 10);
  const welcomeCashback = merchant.welcomeCashback ?? 5;
  const pointsConversionPoints = merchant.pointsConversionPoints || 100;
  const pointsConversionAmount = merchant.pointsConversionAmount || 10;
  const currency = merchant.currency || "DH";

  const handleVerifyPin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pinCode || pinCode.trim().length !== 4) {
      setPinModal((prev) => ({
        ...prev,
        errorMsg:
          locale === "ar"
            ? "يرجى إدخال رمز الأمان المكون من 4 أرقام"
            : locale === "fr"
            ? "Veuillez entrer le code PIN à 4 chiffres"
            : "Por favor introduce el código PIN de 4 dígitos",
      }));
      return;
    }

    const normalizedPhone = normalizeMoroccanPhone(phone);
    setPhone(normalizedPhone);

    if (!isValidMoroccanPhone(normalizedPhone)) {
      setPinModal((prev) => ({
        ...prev,
        errorMsg:
          locale === "ar"
            ? "يرجى إدخال رقم هاتف مغربي صحيح يتكون من 10 أرقام (مثال: 0612345678)"
            : locale === "fr"
            ? "Veuillez saisir un numéro marocain valide à 10 chiffres (ex: 0612345678)"
            : "Introduce un número marroquí válido de 10 dígitos (ej: 0612345678)",
      }));
      return;
    }

    setVerifyingPin(true);
    setPinModal((prev) => ({ ...prev, errorMsg: null }));

    try {
      const res = await fetch(`/api/join/${merchant.slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: normalizedPhone,
          securityPin: pinCode.trim(),
          lang: locale,
        }),
      });

      const data = await res.json();

      if (res.status === 423 || data.locked) {
        setPinModal((prev) => ({
          ...prev,
          locked: true,
          attemptsRemaining: 0,
          minsRemaining: data.minsRemaining || 15,
          errorMsg:
            data.error ||
            (locale === "ar"
              ? "تم قفل محاولات الاسترجاع مؤقتاً لمدة 15 دقيقة لحماية الحساب."
              : "Compte verrouillé temporairement pendant 15 minutes."),
        }));
        setVerifyingPin(false);
        return;
      }

      if (!res.ok) {
        setPinModal((prev) => ({
          ...prev,
          attemptsRemaining:
            typeof data.attemptsRemaining === "number"
              ? data.attemptsRemaining
              : Math.max(0, prev.attemptsRemaining - 1),
          errorMsg:
            data.error ||
            (locale === "ar" ? "رمز الأمان غير صحيح" : "Code PIN incorrect"),
        }));
        setVerifyingPin(false);
        return;
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("walink_customer_locale", locale);
          savePhoneToStorage(normalizedPhone);
        } catch (err) {
          console.warn("localStorage locale save error:", err);
        }
      }

      // Smooth cross-subdomain navigation to Unified Multi-Store Customer Wallet
      window.location.assign(
        getWalletUrl(locale, { store: data.passSerial, added: "1" })
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "حدث خطأ أثناء التحقق من الرمز";
      setPinModal((prev) => ({ ...prev, errorMsg: msg }));
      setVerifyingPin(false);
    }
  };

  const handleQuickSessionJoin = async () => {
    if (!sessionCustomer?.phone) return;
    setError(null);
    setLoading(true);
    try {
      const effectiveLoyalty =
        sessionCustomer.lockedLoyaltyType || selectedLoyaltyType;
      const res = await fetch(`/api/join/${encodeURIComponent(merchant.slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          name: sessionCustomer.name || "زبون",
          phone: sessionCustomer.phone,
          loyaltyType: effectiveLoyalty,
          ref: refCode || undefined,
          refCode: refCode || undefined,
          lang: locale,
        }),
      });
      const data = (await res.json()) as {
        passSerial?: string;
        error?: string;
      };
      if (!res.ok || !data.passSerial) {
        throw new Error(data.error || "تعذر إضافة البطاقة");
      }
      window.location.assign(
        getWalletUrl(locale, { store: data.passSerial, added: "1" })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "تعذر إضافة البطاقة";
      setError(msg);
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const normalizedPhone = normalizeMoroccanPhone(phone);
    setPhone(normalizedPhone);

    if (!isValidMoroccanPhone(normalizedPhone)) {
      setError(
        locale === "ar"
          ? "رقم الهاتف غير صحيح: يجب أن يتكون من 10 أرقام مغربية (مثال: 0612345678 أو +212 6 12 34 56 78)"
          : locale === "fr"
          ? "Numéro invalide : il doit comporter exactement 10 chiffres (ex: 0612345678 ou +212 6 12 34 56 78)"
          : "Número no válido: debe tener exactamente 10 dígitos (ej: 0612345678 o +212 6 12 34 56 78)"
      );
      return;
    }

    if (isCustomerQrMode && verifiedNewPhone !== normalizedPhone) {
      const lookupOutcome = await performPhoneLookup(
        normalizedPhone,
        locale,
        false
      );
      if (lookupOutcome !== "NOT_FOUND") {
        return;
      }
    }

    if (!name.trim()) {
      if (isCustomerQrMode) {
        setNameHighlightPrompt(true);
        setError(
          locale === "fr"
            ? "Vous êtes un nouveau client ! Veuillez saisir votre nom complet ci-dessus pour créer votre carte."
            : locale === "es"
              ? "¡Eres cliente nuevo! Introduce tu nombre completo arriba para crear tu tarjeta."
              : "أنت زائر جديد! يرجى كتابة اسمك الكامل في الخانة أعلاه لإصدار بطاقتك الآن."
        );
        setTimeout(() => nameInputRef.current?.focus(), 50);
      } else {
        setError(
          locale === "ar"
            ? "يرجى كتابة الاسم الكامل"
            : locale === "fr"
            ? "Veuillez entrer votre nom complet"
            : "Por favor introduce tu nombre completo"
        );
      }
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(`/api/join/${merchant.slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          name: name.trim(),
          phone: normalizedPhone,
          loyaltyType: selectedLoyaltyType,
          ref: refCode || undefined,
          refCode: refCode || undefined,
          securityPin: customPin.trim() || undefined,
          lang: locale,
        }),
      });

      const data = await res.json();

      if (res.status === 423 || data.locked) {
        setPinModal({
          isOpen: true,
          locked: true,
          attemptsRemaining: 0,
          minsRemaining: data.minsRemaining || 15,
          errorMsg: data.error,
        });
        setLoading(false);
        return;
      }

      if (data.requiresPin) {
        setPinModal({
          isOpen: true,
          maskedName: data.maskedName,
          maskedPhone: data.maskedPhone,
          attemptsRemaining: data.attemptsRemaining ?? 5,
          locked: false,
          errorMsg: null,
        });
        setLoading(false);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Failed to create pass");
      }

      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("walink_customer_locale", locale);
          savePhoneToStorage(normalizedPhone);
        } catch (err) {
          console.warn("localStorage locale save error:", err);
        }
      }

      // Smooth cross-subdomain navigation to Unified Multi-Store Customer Wallet
      window.location.assign(
        getWalletUrl(locale, { store: data.passSerial, added: "1" })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "حدث خطأ أثناء إنشاء البطاقة";
      setError(msg);
      setLoading(false);
    }
  };

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="w-full max-w-[460px] mx-auto min-h-screen bg-[#EFEAE4] flex flex-col justify-between p-4 sm:p-6 text-[#161514] selection:bg-[#F85B04] selection:text-white"
    >
      <div className="bg-white rounded-2xl p-5 sm:p-7 border border-[#161514]/10 shadow-sm space-y-6">
        {/* Top Header Store Identity Badge & Language Pill (Stealth Mode: zero Walink links) */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#EFEAE4] border border-[#161514]/10 text-[#161514] text-xs font-bold tracking-tight min-w-0">
            <span
              className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: merchant.primaryColor || "#F85B04" }}
            >
              <MerchantLogoIcon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span className="truncate font-bold text-[#161514]">
              {merchant.name}
            </span>
          </div>

          {/* Quick Corner Language Selector */}
          <div className="flex items-center gap-1 bg-[#EFEAE4] border border-[#161514]/10 rounded-full p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => changeLocale("ar")}
              className={`px-2.5 py-0.5 rounded-full transition ${
                locale === "ar"
                  ? "bg-[#F85B04] text-white shadow-sm"
                  : "text-[#161514]/65 hover:text-[#161514]"
              }`}
            >
              عربي
            </button>
            <button
              type="button"
              onClick={() => changeLocale("fr")}
              className={`px-2.5 py-0.5 rounded-full transition ${
                locale === "fr"
                  ? "bg-[#F85B04] text-white shadow-sm"
                  : "text-[#161514]/65 hover:text-[#161514]"
              }`}
            >
              FR
            </button>
            <button
              type="button"
              onClick={() => changeLocale("es")}
              className={`px-2.5 py-0.5 rounded-full transition ${
                locale === "es"
                  ? "bg-[#F85B04] text-white shadow-sm"
                  : "text-[#161514]/65 hover:text-[#161514]"
              }`}
            >
              ES
            </button>
          </div>
        </div>

        {refCode && (
          <div className="p-3.5 rounded-2xl bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] text-xs font-bold flex items-center gap-2.5 shadow-sm">
            <Gift className="w-4 h-4 text-[#D97706] shrink-0" />
            <span>{t.walletEnterprise.referral.referredBanner}</span>
          </div>
        )}

        <div className="text-center space-y-2">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#161514] tracking-tight leading-tight">
            {locale === "ar" ? (
              <>
                احصل على بطاقة ولاء <span className="text-[#DA5004]">{merchant.name}</span> في ثوانٍ
              </>
            ) : locale === "fr" ? (
              <>
                Obtenez votre carte <span className="text-[#DA5004]">{merchant.name}</span> en 5s
              </>
            ) : (
              <>
                Obtén tu tarjeta de <span className="text-[#DA5004]">{merchant.name}</span> en 5s
              </>
            )}
          </h1>
        </div>

        {/* Live Morphing Wallet Pass Preview */}
        <div className="py-1">
          <WalletPassPreview
            name={merchant.name}
            niche={merchant.niche}
            logoIcon={merchant.logoIcon}
            primaryColor={merchant.primaryColor}
            bgGradient={merchant.bgGradient}
            loyaltyType={selectedLoyaltyType}
            stampsRequired={merchant.stampsRequired}
            rewardName={merchant.rewardName}
            cashbackType={cashbackType}
            cashbackRate={cashbackRate}
            cashbackBalance={welcomeCashback}
            pointsConversionPoints={pointsConversionPoints}
            pointsConversionAmount={pointsConversionAmount}
            currency={currency}
            stamps={1}
            memberCode="----"
            compact
            locale={locale}
          />
        </div>

        {isCustomerQrMode && qrStage === "self_stamp" && (
          <form onSubmit={handleSelfStampSubmit} className="space-y-4">
            {error && (
              <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-[#DA5004] block">
                  {locale === "fr"
                    ? "Carte reconnue ✓"
                    : locale === "es"
                      ? "Tarjeta reconocida ✓"
                      : "مرحباً بعودتك ✓"}
                </span>
                <p className="text-xs font-bold text-[#161514] truncate">
                  {lookupInfo?.maskedName ? `${lookupInfo.maskedName} • ` : ""}
                  <span dir="ltr" className="font-mono">
                    {lookupInfo?.maskedPhone || phone}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearStoredPhone();
                  setLookupInfo(null);
                  setVerifiedNewPhone(null);
                  setNameHighlightPrompt(false);
                  setPhone("");
                  setDailyCode("");
                  setError(null);
                  setQrStage("entry");
                }}
                className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white border border-[#161514]/15 text-[11px] font-bold text-[#161514] hover:bg-[#EFEAE4] shrink-0 cursor-pointer"
              >
                {locale === "fr"
                  ? "Changer"
                  : locale === "es"
                    ? "Cambiar"
                    : "تغيير الرقم"}
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="unified-daily-code" className="text-xs font-bold text-[#161514] block">
                {locale === "fr"
                  ? "Code du jour (4 chiffres demandé au caissier)"
                  : locale === "es"
                    ? "Código del día (4 dígitos en caja)"
                    : "كود اليوم (4 أرقام — اطلبه من الكاشير)"}
              </label>
              <input
                id="unified-daily-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={4}
                required
                value={dailyCode}
                onChange={(e) =>
                  setDailyCode(e.target.value.replace(/\D/g, "").slice(0, 4))
                }
                placeholder="••••"
                className="w-full text-center tracking-[0.55em] text-2xl font-mono py-3.5 rounded-2xl bg-white border-2 border-[#161514]/15 focus:border-[#F85B04] focus:outline-none focus:ring-2 focus:ring-[#F85B04]/20 transition font-extrabold tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={stampSubmitting || dailyCode.length !== 4}
              className="w-full min-h-[48px] py-3.5 px-6 rounded-full font-bold text-sm bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white shadow-md shadow-[#F85B04]/25 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {stampSubmitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {locale === "fr"
                      ? "Valider et recevoir mon tampon"
                      : locale === "es"
                        ? "Validar y recibir mi sello"
                        : "تأكيد وأخذ طابع اليوم"}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                setPinModal({
                  isOpen: true,
                  maskedName: lookupInfo?.maskedName,
                  maskedPhone: lookupInfo?.maskedPhone,
                  attemptsRemaining: 5,
                  locked: false,
                  errorMsg: null,
                })
              }
              className="w-full min-h-[44px] py-2 text-[11px] font-bold text-[#DA5004] hover:underline flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {locale === "fr"
                  ? "Ouvrir ma carte avec mon code PIN"
                  : locale === "es"
                    ? "Abrir mi tarjeta con mi PIN"
                    : "أو افتح بطاقتك مباشرة برمز PIN"}
              </span>
            </button>
          </form>
        )}

        {isCustomerQrMode && qrStage === "stamped_result" && stampOutcome && (
          <div className="space-y-4">
            <div
              className={`p-5 rounded-2xl border text-center space-y-3 ${
                stampOutcome.kind === "STAMPED"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-white shadow-sm">
                {stampOutcome.kind === "STAMPED" ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-6 h-6 text-amber-600" />
                )}
              </div>
              <p className="text-sm font-bold leading-relaxed">
                {stampOutcome.message}
              </p>
              {typeof stampOutcome.stamps === "number" &&
                typeof stampOutcome.stampsRequired === "number" && (
                  <p className="font-mono font-extrabold text-base text-[#161514] tabular-nums">
                    {stampOutcome.stamps} / {stampOutcome.stampsRequired}
                  </p>
                )}
            </div>

            {stampOutcome.passSerial && (
              <a
                href={getWalletUrl(locale, { store: stampOutcome.passSerial })}
                className="w-full min-h-[48px] py-3.5 px-5 rounded-full font-bold text-sm bg-gradient-to-r from-[#F9742A] to-[#F85B04] text-white shadow-md flex items-center justify-center gap-2"
              >
                <span>
                  {locale === "fr"
                    ? "Ouvrir ma carte (avec scanner QR intégré)"
                    : locale === "es"
                      ? "Abrir mi tarjeta (con escáner QR)"
                      : "فتح بطاقتي الرقمية (مع كاميرا مسح QR)"}
                </span>
                <ExternalLink className="w-4 h-4" />
              </a>
            )}

            <button
              type="button"
              onClick={() => {
                setStampOutcome(null);
                setError(null);
                setQrStage("self_stamp");
              }}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#EFEAE4] border border-[#161514]/10 text-xs font-bold text-[#161514] hover:bg-[#E5DFD7] cursor-pointer"
            >
              {locale === "fr"
                ? "Retour"
                : locale === "es"
                  ? "Volver"
                  : "العودة"}
            </button>
          </div>
        )}

        {(!isCustomerQrMode || qrStage === "entry") && (
          <>
            {sessionActive && sessionCustomer ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-[#EFEAE4]/70 border border-[#161514]/10 space-y-1.5">
                  <p className="text-sm font-extrabold text-[#161514]">
                    {locale === "fr"
                      ? `Bonjour ${sessionCustomer.name || ""} !`
                      : locale === "es"
                        ? `¡Hola ${sessionCustomer.name || ""}!`
                        : `أهلاً ${sessionCustomer.name || ""}! محفظتك مفعّلة`}
                  </p>
                  <p className="text-xs text-[#161514]/70 leading-relaxed">
                    {sessionCustomer.existingPassSerial
                      ? locale === "fr"
                        ? "Vous possédez déjà une carte dans cette enseigne."
                        : locale === "es"
                          ? "Ya tienes una tarjeta en esta tienda."
                          : `لديك بالفعل بطاقة مفعلة في ${merchant.name}.`
                      : locale === "fr"
                        ? "Ajoutez cette carte en un seul clic sans ressaisir vos coordonnées."
                        : locale === "es"
                          ? "Añade esta tarjeta en un clic sin volver a escribir tus datos."
                          : `أضف بطاقة ${merchant.name} مباشرة بنقرة واحدة بدون إعادة كتابة بياناتك.`}
                  </p>
                </div>

                {loyaltyMode === "BOTH" &&
                  !sessionCustomer.existingPassSerial &&
                  !sessionCustomer.lockedLoyaltyType && (
                    <div className="space-y-2">
                      <span className="text-xs font-bold text-[#161514] block">
                        {t.onboarding.chooseProgram}
                      </span>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedLoyaltyType("STAMPS")}
                          className={`p-3.5 rounded-2xl text-start transition-all border ${
                            selectedLoyaltyType === "STAMPS"
                              ? "bg-[#F85B04]/10 border-[#F85B04] shadow-sm ring-1 ring-[#F85B04]"
                              : "bg-white border-[#161514]/10 hover:bg-[#EFEAE4] text-[#161514]/65"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-[#DA5004]">
                            <Gift className="w-4 h-4" />
                            <span>{t.onboarding.stampsProgramTitle}</span>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedLoyaltyType("CASHBACK")}
                          className={`p-3.5 rounded-2xl text-start transition-all border ${
                            selectedLoyaltyType === "CASHBACK"
                              ? "bg-[#FFFBEB] border-[#D97706] shadow-sm ring-1 ring-[#D97706]"
                              : "bg-white border-[#161514]/10 hover:bg-[#EFEAE4] text-[#161514]/65"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-[#B45309]">
                            <Coins className="w-4 h-4" />
                            <span>
                              {cashbackType === "POINTS"
                                ? formatCashbackRateDisplay(
                                    cashbackRate,
                                    "POINTS",
                                    currency,
                                    locale
                                  )
                                : t.onboarding.cashbackProgramTitle.replace(
                                    "{rate}",
                                    String(cashbackRate)
                                  )}
                            </span>
                          </div>
                        </button>
                      </div>
                    </div>
                  )}

                {error && (
                  <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {sessionCustomer.existingPassSerial ? (
                  <button
                    type="button"
                    onClick={() => {
                      window.location.assign(
                        getWalletUrl(locale, {
                          store: sessionCustomer.existingPassSerial,
                        })
                      );
                    }}
                    className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl bg-[#F85B04] hover:bg-[#e05203] text-white font-extrabold text-sm shadow-lg shadow-[#F85B04]/25 flex items-center justify-center gap-2 transition"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {locale === "fr"
                        ? "Ouvrir ma carte"
                        : locale === "es"
                          ? "Abrir mi tarjeta"
                          : "فتح بطاقتي في المحفظة"}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleQuickSessionJoin}
                    className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl bg-[#F85B04] hover:bg-[#e05203] disabled:opacity-60 text-white font-extrabold text-sm shadow-lg shadow-[#F85B04]/25 flex items-center justify-center gap-2 transition"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {loading
                        ? locale === "fr"
                          ? "Ajout en cours..."
                          : locale === "es"
                            ? "Añadiendo..."
                            : "جاري إضافة البطاقة..."
                        : locale === "fr"
                          ? `Ajouter la carte ${merchant.name}`
                          : locale === "es"
                            ? `Añadir tarjeta ${merchant.name}`
                            : `إضافة بطاقة ${merchant.name} مباشرة`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSessionActive(false);
                    setName("");
                    setPhone("");
                    setError(null);
                  }}
                  className="w-full min-h-[44px] py-2 text-xs font-bold text-[#161514]/60 hover:text-[#161514] transition"
                >
                  {locale === "fr"
                    ? "Utiliser un autre numéro"
                    : locale === "es"
                      ? "Usar otro número"
                      : "أو التسجيل برقم هاتف آخر"}
                </button>
              </div>
            ) : (
              <>
            {isCustomerQrMode && (
              <div className="p-3.5 rounded-2xl bg-[#EFEAE4]/70 border border-[#161514]/10 flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#F85B04]/15 text-[#DA5004] flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" aria-hidden="true" />
                </div>
                <p className="text-xs text-[#161514]/80 font-medium leading-relaxed">
                  {locale === "fr"
                    ? "Nouveau client : saisissez nom et téléphone. Déjà client : saisissez uniquement votre numéro pour recevoir le tampon du jour."
                    : locale === "es"
                      ? "Cliente nuevo: introduce nombre y teléfono. Ya eres cliente: solo tu número para recibir el sello de hoy."
                      : "زبون جديد؟ أدخل اسمك ورقمك. لديك بطاقة من قبل؟ أدخل رقم الهاتف فقط واترك الاسم فارغاً."}
                </p>
              </div>
            )}

            {/* Dual Loyalty Program Choice (If merchant has BOTH) */}
            {loyaltyMode === "BOTH" && (
              <div className="space-y-2">
                <span className="text-xs font-bold text-[#161514] block">
                  {t.onboarding.chooseProgram}
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedLoyaltyType("STAMPS")}
                    className={`p-3.5 rounded-2xl text-start transition-all border ${
                      selectedLoyaltyType === "STAMPS"
                        ? "bg-[#F85B04]/10 border-[#F85B04] shadow-sm ring-1 ring-[#F85B04]"
                        : "bg-white border-[#161514]/10 hover:bg-[#EFEAE4] text-[#161514]/65"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs text-[#DA5004]">
                      <Gift className="w-4 h-4" />
                      <span>{t.onboarding.stampsProgramTitle}</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedLoyaltyType("CASHBACK")}
                    className={`p-3.5 rounded-2xl text-start transition-all border ${
                      selectedLoyaltyType === "CASHBACK"
                        ? "bg-[#FFFBEB] border-[#D97706] shadow-sm ring-1 ring-[#D97706]"
                        : "bg-white border-[#161514]/10 hover:bg-[#EFEAE4] text-[#161514]/65"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs text-[#B45309]">
                      <Coins className="w-4 h-4" />
                      <span>
                        {cashbackType === "POINTS"
                          ? locale === "fr"
                            ? `Programme Points (${formatCashbackRateDisplay(cashbackRate, "POINTS", currency, "fr")})`
                            : locale === "es"
                              ? `Programa Puntos (${formatCashbackRateDisplay(cashbackRate, "POINTS", currency, "es")})`
                              : `برنامج النقاط (${formatCashbackRateDisplay(cashbackRate, "POINTS", currency, "ar")})`
                          : t.onboarding.cashbackProgramTitle.replace(
                              "{rate}",
                              String(cashbackRate)
                            )}
                      </span>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Customer Onboarding Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label htmlFor="join-full-name" className="text-xs font-bold text-[#161514] block">
                    {t.onboarding.nameLabel}
                  </label>
                  {isCustomerQrMode && (
                    <span className="text-[11px] font-semibold text-[#DA5004]">
                      {locale === "fr"
                        ? "(Nouveau client uniquement — vide si déjà inscrit)"
                        : locale === "es"
                          ? "(Solo nuevo cliente — vacío si ya estás registrado)"
                          : "(للزبون الجديد فقط — إذا كنت مسجلاً اتركه فارغاً)"}
                    </span>
                  )}
                </div>
                <input
                  id="join-full-name"
                  ref={nameInputRef}
                  type="text"
                  required={!isCustomerQrMode}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameHighlightPrompt) setNameHighlightPrompt(false);
                  }}
                  placeholder={t.onboarding.namePlaceholder}
                  className={`w-full px-4 py-3 rounded-2xl bg-white border-2 text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:ring-2 focus:ring-[#F85B04]/20 transition text-base font-medium ${
                    nameHighlightPrompt
                      ? "border-[#F85B04] ring-2 ring-[#F85B04]/25"
                      : "border-[#161514]/10 hover:border-[#161514]/15"
                  }`}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="join-phone-input" className="text-xs font-bold text-[#161514] block">
                  {t.onboarding.phoneLabel}
                </label>
                <div className="relative">
                  <input
                    id="join-phone-input"
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    maxLength={22}
                    autoComplete="tel"
                    required
                    value={phone}
                    onChange={(e) => {
                      setPhone(formatPhoneInputValue(e.target.value));
                      setVerifiedNewPhone(null);
                    }}
                    onBlur={() => setPhone((prev) => normalizeMoroccanPhone(prev))}
                    placeholder={t.onboarding.phonePlaceholder}
                    className={`w-full px-4 py-3 rounded-2xl bg-white border-2 border-[#161514]/10 hover:border-[#161514]/15 text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:ring-2 focus:ring-[#F85B04]/20 transition text-base font-mono font-medium ${isRTL ? "text-right" : "text-left"}`}
                  />
                  <Smartphone className={`w-4 h-4 text-[#8696A0] absolute ${isRTL ? "left-4" : "right-4"} top-1/2 -translate-y-1/2 pointer-events-none`} />
                </div>
              </div>

              {/* Optional Security PIN Creation for New Pass */}
              <div className="space-y-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowPinInput(!showPinInput)}
                  className="text-[11px] font-bold text-[#DA5004] hover:underline flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>
                    {showPinInput
                      ? (locale === "ar" ? "إخفاء رمز الأمان (PIN)" : locale === "fr" ? "Masquer code PIN" : "Ocultar PIN")
                      : (locale === "ar" ? "+ تعيين رمز أمان مخصص للبطاقة (PIN اختياري)" : locale === "fr" ? "+ Définir un code PIN personnalisé (optionnel)" : "+ Definir PIN personalizado (opcional)")}
                  </span>
                </button>

                {showPinInput && (
                  <div className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-1.5 animate-in fade-in duration-150">
                    <label htmlFor="join-custom-pin" className="text-[11px] font-bold text-[#161514] flex items-center justify-between">
                      <span>{locale === "ar" ? "رمز أمان البطاقة (4 أرقام):" : locale === "fr" ? "Code PIN de sécurité (4 chiffres):" : "Código PIN de seguridad (4 dígitos):"}</span>
                      <span className="text-[10px] text-[#161514]/65 font-normal">{locale === "ar" ? "اختياري" : "Optionnel"}</span>
                    </label>
                    <div className="relative">
                      <input
                        id="join-custom-pin"
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        pattern="[0-9]*"
                        value={customPin}
                        onChange={(e) => setCustomPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                        placeholder={locale === "ar" ? "مثال: 1234 (الافتراضي كود العضوية)" : "Ex: 1234"}
                        className="w-full px-4 py-2.5 rounded-xl bg-white border-2 border-[#161514]/10 hover:border-[#161514]/15 text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:ring-1 focus:ring-[#F85B04] text-base font-mono tracking-widest"
                      />
                      <Lock className={`w-3.5 h-3.5 text-[#8696A0] absolute ${isRTL ? "left-3" : "right-3"} top-1/2 -translate-y-1/2 pointer-events-none`} />
                    </div>
                    <p className="text-[10px] text-[#161514]/65 leading-snug">
                      {locale === "ar"
                        ? "يُستخدم هذا الرمز لحماية رصيدك واسترجاع بطاقتك إذا قمت بحذفها أو غيرت هاتفك. في حال عدم إدخاله، سيكون رمزك هو كود عضويتك."
                        : locale === "fr"
                        ? "Utilisé pour protéger vos récompenses et récupérer votre pass. Par défaut, votre code sera votre numéro d'adhérent."
                        : "Usado para proteger tus puntos y recuperar tu tarjeta. Por defecto, será tu código de socio."}
                    </p>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || checkingPhone}
                className="w-full min-h-[48px] py-3.5 px-6 rounded-full font-bold text-sm bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white shadow-md shadow-[#F85B04]/25 transition-all duration-200 transform hover:-translate-y-0.5 active:translate-y-0 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {loading || checkingPhone ? (
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : isCustomerQrMode ? (
                  name.trim().length > 0 ? (
                    <>
                      <span>
                        {locale === "fr"
                          ? "Créer la carte / Continuer"
                          : locale === "es"
                            ? "Crear tarjeta / Continuar"
                            : "إنشاء البطاقة / متابعة"}
                      </span>
                      <CheckCircle2 className="w-4 h-4" />
                    </>
                  ) : (
                    <>
                      <span>
                        {locale === "fr"
                          ? "Continuer"
                          : locale === "es"
                            ? "Continuar"
                            : "متابعة"}
                      </span>
                      <ArrowLeft className={`w-4 h-4 ${isRTL ? "" : "rotate-180"}`} />
                    </>
                  )
                ) : (
                  <>
                    <span>{t.onboarding.submitBtn}</span>
                    <CheckCircle2 className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
              </>
            )}
          </>
        )}
      </div>

      {/* Footer Security Badges */}
      <div className="pt-6 pb-2 text-center space-y-2 text-[11px] text-[#161514]/65 font-medium">
        <div className="flex items-center justify-center gap-2">
          <Lock className="w-3.5 h-3.5 text-[#DA5004]" />
          <span>Apple Wallet &amp; Google Wallet • مشفّرة 100%</span>
        </div>
        <p>© {new Date().getFullYear()} {merchant.name}</p>
      </div>

      {/* Security PIN Verification Modal for Existing Customers */}
      {pinModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div
            dir={isRTL ? "rtl" : "ltr"}
            className="relative w-full max-w-sm bg-white border border-[#161514]/10 rounded-3xl shadow-2xl p-6 text-[#161514] space-y-4"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#161514]/10">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#F85B04]/10 text-[#DA5004] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-[#161514]">
                    {locale === "ar"
                      ? "استرجاع البطاقة وتأكيد الهوية"
                      : locale === "fr"
                      ? "Récupération sécurisée du pass"
                      : "Recuperación segura de tarjeta"}
                  </h3>
                  <span className="text-[10px] text-[#161514]/65 block">
                    {merchant.name}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPinModal({
                    isOpen: false,
                    attemptsRemaining: 5,
                    errorMsg: null,
                  })
                }
                className="p-1.5 rounded-xl hover:bg-[#EFEAE4] text-[#161514]/65"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Locked State Alert */}
            {pinModal.locked ? (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-red-900">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>
                    {locale === "ar"
                      ? "تم قفل محاولات الاسترجاع مؤقتاً"
                      : "Compte temporairement verrouillé"}
                  </span>
                </div>
                <p className="text-[11px] text-red-700 leading-relaxed">
                  {pinModal.errorMsg ||
                    (locale === "ar"
                      ? `لحماية رصيدك من محاولات التخمين، تم قفل الحساب لمدة ${
                          pinModal.minsRemaining || 15
                        } دقيقة. يمكنك مراجعة الكاشير في المتجر لإلغاء القفل فوراً.`
                      : "Compte verrouillé pour 15 min. Contactez le caissier pour débloquer immédiatement.")}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setPinModal({
                      isOpen: false,
                      attemptsRemaining: 5,
                      errorMsg: null,
                    })
                  }
                  className="w-full mt-2 py-2.5 rounded-xl bg-red-600 text-white font-bold text-xs hover:bg-red-700 transition"
                >
                  {locale === "ar" ? "حسناً، فهمت" : "Compris"}
                </button>
              </div>
            ) : (
              <form onSubmit={handleVerifyPin} className="space-y-4">
                {/* Masked Customer Identity */}
                <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-2">
                  <span className="text-[11px] text-[#161514]/65 block">
                    {locale === "ar"
                      ? "تم العثور على بطاقة مسجلة بهذا الرقم:"
                      : "Un pass existe déjà pour ce numéro :"}
                  </span>
                  <div className="flex items-center justify-between text-xs font-bold text-[#161514]">
                    <span>
                      {locale === "ar" ? "الاسم:" : "Nom :"} {pinModal.maskedName || "••••"}
                    </span>
                    <span className="font-mono text-[#DA5004]">
                      {pinModal.maskedPhone || phone}
                    </span>
                  </div>
                </div>

                {/* Error Banner */}
                {pinModal.errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                    <span>{pinModal.errorMsg}</span>
                  </div>
                )}

                {/* PIN Input */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#161514] flex items-center justify-between">
                    <span>
                      {locale === "ar"
                        ? "أدخل رمز الأمان (PIN من 4 أرقام):"
                        : "Entrez votre code PIN (4 chiffres) :"}
                    </span>
                    <span className="text-[10px] font-bold text-amber-600">
                      {locale === "ar"
                        ? `متبقي ${pinModal.attemptsRemaining} محاولات`
                        : `${pinModal.attemptsRemaining} essais restants`}
                    </span>
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    pattern="[0-9]*"
                    autoFocus
                    required
                    value={pinCode}
                    onChange={(e) =>
                      setPinCode(e.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    placeholder="••••"
                    className="w-full text-center tracking-[0.5em] text-2xl font-mono py-3 rounded-2xl bg-white border-2 border-[#161514]/10 hover:border-[#161514]/15 focus:border-[#F85B04] focus:outline-none transition font-bold"
                  />
                </div>

                {/* Helpful Hint */}
                <p className="text-[11px] text-[#161514]/65 leading-snug">
                  {locale === "ar"
                    ? "💡 رمز الأمان الافتراضي هو كود عضويتك المكون من 4 أرقام (#xxxx) الموجود على بطاقتك السابقة أو إشعار المتجر، أو الرمز المخصص الذي اخترته."
                    : "💡 Le code PIN par défaut est votre code membre (#xxxx) à 4 chiffres."}
                </p>

                {/* Buttons */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setPinModal({
                        isOpen: false,
                        attemptsRemaining: 5,
                        errorMsg: null,
                      })
                    }
                    className="flex-1 py-3 px-4 rounded-xl border border-[#161514]/15 text-xs font-bold text-[#161514]/65 hover:bg-[#EFEAE4] transition"
                  >
                    {locale === "ar" ? "إلغاء" : "Annuler"}
                  </button>
                  <button
                    type="submit"
                    disabled={verifyingPin || pinCode.length !== 4}
                    className="flex-2 py-3 px-5 rounded-xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] hover:to-[#E25102] text-white text-xs font-bold shadow-md shadow-[#F85B04]/20 transition flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {verifyingPin ? (
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <span>
                          {locale === "ar"
                            ? "تأكيد واسترجاع البطاقة"
                            : "Vérifier & Récupérer"}
                        </span>
                        <CheckCircle2 className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
