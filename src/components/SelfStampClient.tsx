"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  AlertCircle,
  Clock,
  Gift,
  KeyRound,
  Loader2,
  Phone,
  Sparkles,
  ExternalLink,
  Stamp,
  Coins,
} from "lucide-react";
import {
  formatPhoneInputValue,
  formatStamps,
  isValidMoroccanPhone,
  normalizeMoroccanPhone,
} from "@/lib/utils";
import { getPassUrl } from "@/lib/urls";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/lib/i18n/context";

interface SelfStampMerchantProps {
  slug: string;
  name: string;
  city: string;
  niche: string;
  logoIcon: string;
  primaryColor: string;
  stampsRequired: number;
  rewardName: string;
  loyaltyMode: string;
  cooldownHours: number;
}

interface SelfStampSuccessResult {
  kind: "STAMPED";
  customerName: string;
  passSerial: string;
  stamps: number;
  stampsRequired: number;
  isRewardUnlocked: boolean;
  isFirstActivation: boolean;
  message: string;
}

interface SelfStampNoticeResult {
  kind:
    | "CUSTOMER_NOT_FOUND"
    | "CASHBACK_REQUIRES_CASHIER"
    | "REWARD_ALREADY_READY"
    | "COOLDOWN_ACTIVE"
    | "ERROR";
  message: string;
  passSerial?: string;
  stamps?: number;
  stampsRequired?: number;
}

const STORAGE_PREFIX = "walink_selfstamp_phone_";

export default function SelfStampClient({
  merchant,
  stampToken,
}: {
  merchant: SelfStampMerchantProps;
  stampToken: string;
}) {
  const { locale, isRTL } = useI18n();

  const [phone, setPhone] = useState<string>("");
  const [rememberedPhone, setRememberedPhone] = useState<string | null>(null);
  const [dailyCode, setDailyCode] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [result, setResult] = useState<
    SelfStampSuccessResult | SelfStampNoticeResult | null
  >(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = window.localStorage.getItem(`${STORAGE_PREFIX}${merchant.slug}`);
      if (saved && isValidMoroccanPhone(normalizeMoroccanPhone(saved))) {
        const formatted = formatPhoneInputValue(saved);
        setPhone(formatted);
        setRememberedPhone(formatted);
      }
    } catch {
      // Ignore storage access restriction
    }
  }, [merchant.slug]);

  const labels = {
    badge:
      locale === "fr"
        ? "Tampon instantané à la caisse"
        : locale === "es"
          ? "Sello instantáneo en caja"
          : "ختم الزيارة السريع عند الكاشير",
    subtitle:
      locale === "fr"
        ? `Demandez le code du jour (4 chiffres) au caissier pour valider votre passage chez ${merchant.name}.`
        : locale === "es"
          ? `Pide el código del día (4 dígitos) en caja para validar tu visita en ${merchant.name}.`
          : `أدخل رقم هاتفك وكود اليوم (4 أرقام) الذي يمليه عليك الكاشير لإضافة ختمك في ${merchant.name}.`,
    phoneLabel:
      locale === "fr"
        ? "Votre numéro de téléphone *"
        : locale === "es"
          ? "Tu número de teléfono *"
          : "رقم هاتفك المسجل في البطاقة *",
    codeLabel:
      locale === "fr"
        ? "Code du jour (4 chiffres) *"
        : locale === "es"
          ? "Código del día (4 dígitos) *"
          : "كود اليوم من الكاشير (4 أرقام) *",
    submitBtn:
      locale === "fr"
        ? "Valider mon tampon maintenant"
        : locale === "es"
          ? "Añadir mi sello ahora"
          : "تأكيد وإضافة الختم الآن",
    submittingBtn:
      locale === "fr"
        ? "Validation en cours..."
        : locale === "es"
          ? "Validando..."
          : "جاري إضافة الختم...",
    changePhone:
      locale === "fr"
        ? "Changer de numéro"
        : locale === "es"
          ? "Cambiar número"
          : "تغيير الرقم",
    openPass:
      locale === "fr"
        ? "Ouvrir ma carte digitale"
        : locale === "es"
          ? "Abrir mi tarjeta digital"
          : "فتح بطاقتي الرقمية",
    joinNow:
      locale === "fr"
        ? "Créer votre carte en 5 secondes"
        : locale === "es"
          ? "Crea tu tarjeta en 5 segundos"
          : "أنشئ بطاقتك في 5 ثوانٍ",
    footerText:
      locale === "fr"
        ? `Programme fidélité ${merchant.name} • Protection ${merchant.cooldownHours}h`
        : locale === "es"
          ? `Programa de fidelidad ${merchant.name} • Bloqueo ${merchant.cooldownHours}h`
          : `برنامج الولاء الرقمي ${merchant.name} • قفل الحماية ${merchant.cooldownHours} ساعة`,
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);

    const normalized = normalizeMoroccanPhone(phone);
    if (!isValidMoroccanPhone(normalized)) {
      setResult({
        kind: "ERROR",
        message:
          locale === "fr"
            ? "Numéro invalide : saisissez un numéro marocain à 10 chiffres (ex: 0612345678)."
            : locale === "es"
              ? "Número inválido: introduce un número marroquí de 10 dígitos (ej: 0612345678)."
              : "رقم الهاتف غير صحيح. أدخل رقماً مغربياً من 10 أرقام (مثال: 0612345678).",
      });
      return;
    }

    const cleanCode = dailyCode.replace(/\D/g, "").slice(0, 4);
    if (!/^\d{4}$/.test(cleanCode)) {
      setResult({
        kind: "ERROR",
        message:
          locale === "fr"
            ? "Veuillez saisir le code du jour composé exactement de 4 chiffres."
            : locale === "es"
              ? "Introduce el código del día de exactamente 4 dígitos."
              : "يرجى إدخال كود اليوم المكون من 4 أرقام صحيحة.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/stamp/${encodeURIComponent(merchant.slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          token: stampToken,
          phone: normalized,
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
        customer?: {
          name: string;
          passSerial: string;
          stamps: number;
          stampsRequired: number;
        };
        isRewardUnlocked?: boolean;
        isFirstActivation?: boolean;
      };

      if (res.ok && data.success && data.customer) {
        try {
          window.localStorage.setItem(
            `${STORAGE_PREFIX}${merchant.slug}`,
            normalized
          );
          setRememberedPhone(formatPhoneInputValue(normalized));
        } catch {
          // ignore storage failure
        }

        setDailyCode("");
        setResult({
          kind: "STAMPED",
          customerName: data.customer.name,
          passSerial: data.customer.passSerial,
          stamps: data.customer.stamps,
          stampsRequired: data.customer.stampsRequired,
          isRewardUnlocked: Boolean(data.isRewardUnlocked),
          isFirstActivation: Boolean(data.isFirstActivation),
          message: data.message || "تم إضافة الختم بنجاح!",
        });
        return;
      }

      if (data.errorCode === "CUSTOMER_NOT_FOUND") {
        setResult({
          kind: "CUSTOMER_NOT_FOUND",
          message:
            data.message ||
            "هذا الرقم غير مسجل بعد في المتجر. سجّل الآن في ثوانٍ واستفد من أول هدية!",
        });
        return;
      }

      if (data.errorCode === "CASHBACK_REQUIRES_CASHIER") {
        setResult({
          kind: "CASHBACK_REQUIRES_CASHIER",
          passSerial: data.passSerial,
          message:
            data.message ||
            "بطاقتك بنظام الكاش باك — اعرض البطاقة على الكاشير لإدخال مبلغ الفاتورة.",
        });
        return;
      }

      if (data.errorCode === "REWARD_ALREADY_READY") {
        setResult({
          kind: "REWARD_ALREADY_READY",
          passSerial: data.passSerial,
          stamps: data.customer?.stamps,
          stampsRequired: data.customer?.stampsRequired,
          message:
            data.message ||
            `مكافأتك (${merchant.rewardName}) مكتملة وجاهزة بالفعل! اعرض بطاقتك على الكاشير لاستلامها.`,
        });
        return;
      }

      if (data.errorCode === "COOLDOWN_ACTIVE") {
        setResult({
          kind: "COOLDOWN_ACTIVE",
          passSerial: data.passSerial,
          message:
            data.message ||
            "تم احتساب ختم زيارتك بالفعل خلال هذه الفترة. شكراً لزيارتك!",
        });
        return;
      }

      setResult({
        kind: "ERROR",
        message:
          data.message ||
          data.error ||
          "تعذر التحقق من الكود، يرجى التأكد والمحاولة مجدداً.",
      });
    } catch {
      setResult({
        kind: "ERROR",
        message:
          locale === "fr"
            ? "Erreur de connexion au serveur, veuillez réessayer."
            : locale === "es"
              ? "Error de conexión con el servidor, inténtalo de nuevo."
              : "تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-screen bg-[#EFEAE4] text-[#161514] flex flex-col justify-between p-4 sm:p-6 selection:bg-[#F85B04] selection:text-white"
    >
      {/* Top Language Switcher Bar (100% Stealth Mode — Zero Admin/Walink links) */}
      <header className="w-full max-w-[430px] mx-auto flex items-center justify-between py-1">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-[#161514]/10 shadow-xs">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: merchant.primaryColor || "#F85B04" }}
          />
          <span className="text-xs font-extrabold text-[#161514] truncate max-w-[180px]">
            {merchant.name}
          </span>
        </div>

        <LanguageSwitcher size="sm" variant="light" />
      </header>

      <main className="my-auto py-4 w-full max-w-[430px] mx-auto">
        <div className="bg-white rounded-3xl border border-[#161514]/10 shadow-sm p-6 sm:p-7 space-y-5">
          {/* Header Block */}
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-[#F85B04] text-white mx-auto flex items-center justify-center shadow-[0_4px_0_#C14703]">
              <Stamp className="w-7 h-7" />
            </div>

            <div className="font-script inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F85B04]/10 border border-[#F85B04]/25 text-[#DA5004] text-sm font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{labels.badge}</span>
            </div>

            <h1 className="text-xl font-extrabold text-[#161514]">
              {merchant.name}
            </h1>
            <p className="text-xs text-[#161514]/65 leading-relaxed">
              {labels.subtitle}
            </p>
          </div>

          {/* Success State */}
          {result?.kind === "STAMPED" ? (
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white mx-auto flex items-center justify-center shadow-sm">
                  <CheckCircle2 className="w-7 h-7" />
                </div>

                <div>
                  <h2 className="text-base font-extrabold text-emerald-950">
                    {result.customerName}
                  </h2>
                  <p className="text-xs font-semibold text-emerald-800 mt-1 leading-relaxed">
                    {result.message}
                  </p>
                </div>

                {/* Live Stamp Dots */}
                <div className="pt-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {Array.from({ length: result.stampsRequired }).map((_, idx) => {
                      const filled = idx < result.stamps;
                      return (
                        <span
                          key={idx}
                          className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs font-bold transition ${
                            filled
                              ? "bg-[#F85B04] text-white shadow-xs"
                              : "bg-white text-[#161514]/35 border border-[#161514]/15"
                          }`}
                        >
                          {filled ? "✓" : idx + 1}
                        </span>
                      );
                    })}
                  </div>
                  <span className="text-xs font-mono font-bold text-[#161514] tabular-nums block">
                    {formatStamps(result.stamps)} / {result.stampsRequired}
                  </span>
                </div>
              </div>

              <a
                href={getPassUrl(result.passSerial, locale)}
                className="w-full min-h-[52px] px-4 py-3 rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm transition"
              >
                <span>{labels.openPass}</span>
                <ExternalLink className="w-4 h-4 text-[#FA7F3B]" />
              </a>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Result / Notice Alerts */}
              {result && result.kind === "CUSTOMER_NOT_FOUND" && (
                <div
                  role="alert"
                  className="p-4 rounded-2xl bg-[#EFEAE4] border border-[#F85B04]/30 space-y-3 text-center"
                >
                  <p className="text-xs font-bold text-[#161514] leading-relaxed">
                    {result.message}
                  </p>
                  <Link
                    href={`/join/${encodeURIComponent(merchant.slug)}`}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#F85B04] hover:bg-[#DA5004] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>{labels.joinNow} ↗</span>
                  </Link>
                </div>
              )}

              {result && result.kind === "CASHBACK_REQUIRES_CASHIER" && (
                <div
                  role="alert"
                  className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3 text-center"
                >
                  <div className="flex items-center justify-center gap-2 text-amber-900 text-xs font-bold">
                    <Coins className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{result.message}</span>
                  </div>
                  {result.passSerial && (
                    <a
                      href={getPassUrl(result.passSerial, locale)}
                      className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#161514] text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                    >
                      <span>{labels.openPass}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#FA7F3B]" />
                    </a>
                  )}
                </div>
              )}

              {result && result.kind === "REWARD_ALREADY_READY" && (
                <div
                  role="status"
                  className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3 text-center"
                >
                  <div className="flex items-center justify-center gap-2 text-emerald-900 text-xs font-bold">
                    <Gift className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{result.message}</span>
                  </div>
                  {result.passSerial && (
                    <a
                      href={getPassUrl(result.passSerial, locale)}
                      className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#F85B04] text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm"
                    >
                      <span>{labels.openPass}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              )}

              {result && result.kind === "COOLDOWN_ACTIVE" && (
                <div
                  role="status"
                  className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5 text-center"
                >
                  <div className="flex items-center justify-center gap-2 text-amber-900 text-xs font-bold">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{result.message}</span>
                  </div>
                  {result.passSerial && (
                    <a
                      href={getPassUrl(result.passSerial, locale)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-amber-300 text-[#161514] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <span>{labels.openPass}</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#DA5004]" />
                    </a>
                  )}
                </div>
              )}

              {result && result.kind === "ERROR" && (
                <div
                  role="alert"
                  className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs font-bold flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{result.message}</span>
                </div>
              )}

              {/* Phone Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="self-stamp-phone"
                    className="text-xs font-bold text-[#161514] flex items-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#DA5004]" />
                    <span>{labels.phoneLabel}</span>
                  </label>
                  {rememberedPhone && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhone("");
                        setRememberedPhone(null);
                      }}
                      className="text-[11px] font-bold text-[#DA5004] hover:underline cursor-pointer"
                    >
                      {labels.changePhone}
                    </button>
                  )}
                </div>
                <input
                  id="self-stamp-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={22}
                  required
                  value={phone}
                  onChange={(e) => setPhone(formatPhoneInputValue(e.target.value))}
                  placeholder="06 12 34 56 78"
                  dir="ltr"
                  className="w-full min-h-[48px] bg-[#EFEAE4] border border-[#161514]/15 rounded-2xl px-4 py-3 text-base font-mono text-left text-[#161514] tabular-nums placeholder-[#161514]/40 focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
              </div>

              {/* Daily 4-Digit Code Input */}
              <div className="space-y-1.5">
                <label
                  htmlFor="self-stamp-code"
                  className="text-xs font-bold text-[#161514] flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#DA5004]" />
                  <span>{labels.codeLabel}</span>
                </label>
                <input
                  id="self-stamp-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  maxLength={4}
                  required
                  value={dailyCode}
                  onChange={(e) =>
                    setDailyCode(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  placeholder="••••"
                  dir="ltr"
                  className="w-full min-h-[56px] bg-[#EFEAE4] border-2 border-[#161514]/15 rounded-2xl px-4 py-3 text-center text-2xl font-mono font-black tracking-[0.45em] text-[#161514] tabular-nums placeholder-[#161514]/30 focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[52px] px-5 py-3.5 rounded-2xl bg-[#F85B04] hover:bg-[#DA5004] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-[0_4px_0_#C14703] active:translate-y-0.5 transition cursor-pointer disabled:opacity-55"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{labels.submittingBtn}</span>
                  </>
                ) : (
                  <>
                    <Stamp className="w-4 h-4" />
                    <span>{labels.submitBtn}</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </main>

      <footer className="w-full max-w-[430px] mx-auto text-center py-2">
        <p className="text-[11px] text-[#161514]/55 tabular-nums">
          {labels.footerText}
        </p>
      </footer>
    </div>
  );
}
