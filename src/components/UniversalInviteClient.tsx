"use client";

import React, { useState } from "react";
import { Sparkles, UserCheck, Gift, ArrowLeft, ArrowRight, Globe } from "lucide-react";
import { formatPhoneInputValue, isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";
import { Locale } from "@/lib/i18n/translations";

interface UniversalInviteClientProps {
  code: string;
}

const INVITE_COPY: Record<
  Locale,
  {
    badge: string;
    title: string;
    subtitle: string;
    benefit1: string;
    benefit2: string;
    benefit3: string;
    nameLabel: string;
    namePlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    submit: string;
    submitting: string;
    invalidName: string;
    invalidPhone: string;
    networkError: string;
  }
> = {
  ar: {
    badge: "دعوة صديق • بطاقاتي",
    title: "أنشئ محفظتك الرقمية الموحدة",
    subtitle:
      "سجّل مرة واحدة فقط بالاسم ورقم الهاتف لتجمع بطاقات جميع المتاجر والمكافآت في مكان واحد.",
    benefit1: "محفظة واحدة لكل المتاجر بدون تطبيق معقد",
    benefit2: "إضافة بطاقة أي متجر جديد بمسح QR فقط دون إعادة التسجيل",
    benefit3: "تفعيل هدية الدعوة تلقائياً عند زيارتك الأولى",
    nameLabel: "الاسم الكامل",
    namePlaceholder: "مثال: أمين بنعلي",
    phoneLabel: "رقم الهاتف المغربي",
    phonePlaceholder: "06XXXXXXXX",
    submit: "إنشاء محفظتي الآن",
    submitting: "جاري تجهيز محفظتك...",
    invalidName: "يرجى إدخال الاسم الكامل (حرفين على الأقل)",
    invalidPhone: "يرجى إدخال رقم هاتف مغربي صحيح (06 / 07 / 05)",
    networkError: "حدث خطأ في الاتصال، حاول مرة أخرى",
  },
  fr: {
    badge: "Invitation d'un ami • Ma Carte",
    title: "Créez votre portefeuille fidélité unifié",
    subtitle:
      "Inscrivez-vous une seule fois avec votre nom et téléphone pour regrouper toutes vos cartes en un seul endroit.",
    benefit1: "Un seul portefeuille pour toutes vos enseignes",
    benefit2: "Ajoutez un nouveau commerce par simple scan QR",
    benefit3: "Avantage parrainage activé dès votre première visite",
    nameLabel: "Nom complet",
    namePlaceholder: "Ex: Amine Benali",
    phoneLabel: "Numéro de téléphone",
    phonePlaceholder: "06XXXXXXXX",
    submit: "Créer mon portefeuille",
    submitting: "Création en cours...",
    invalidName: "Veuillez saisir votre nom complet",
    invalidPhone: "Veuillez saisir un numéro marocain valide",
    networkError: "Erreur de connexion, veuillez réessayer",
  },
  es: {
    badge: "Invitación de un amigo • Mi Cartera",
    title: "Crea tu cartera de fidelidad unificada",
    subtitle:
      "Regístrate una sola vez con tu nombre y teléfono para reunir todas tus tarjetas y premios en un solo lugar.",
    benefit1: "Una sola cartera para todas tus tiendas",
    benefit2: "Añade cualquier tienda nueva escaneando su QR sin volver a registrarte",
    benefit3: "Recompensa por invitación activada en tu primera visita",
    nameLabel: "Nombre completo",
    namePlaceholder: "Ej: Amine Benali",
    phoneLabel: "Número de teléfono",
    phonePlaceholder: "06XXXXXXXX",
    submit: "Crear mi cartera ahora",
    submitting: "Preparando tu cartera...",
    invalidName: "Por favor, introduce tu nombre completo",
    invalidPhone: "Por favor, introduce un teléfono válido",
    networkError: "Error de conexión, inténtalo de nuevo",
  },
};

export default function UniversalInviteClient({ code }: UniversalInviteClientProps) {
  const [lang, setLang] = useState<Locale>("ar");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const copy = INVITE_COPY[lang];
  const isRtl = lang === "ar";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim();
    const normalizedPhone = normalizeMoroccanPhone(phone);

    if (cleanName.length < 2) {
      setError(copy.invalidName);
      return;
    }

    if (!isValidMoroccanPhone(normalizedPhone)) {
      setError(copy.invalidPhone);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/invite/${encodeURIComponent(code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          phone: normalizedPhone,
          lang,
        }),
        signal: AbortSignal.timeout(10000),
      });

      const data = (await res.json()) as {
        success?: boolean;
        requiresUnlock?: boolean;
        redirectUrl?: string;
        error?: string;
      };

      if (!res.ok || !data.success || !data.redirectUrl) {
        setError(data.error || copy.networkError);
        setSubmitting(false);
        return;
      }

      window.location.assign(data.redirectUrl);
    } catch {
      setError(copy.networkError);
      setSubmitting(false);
    }
  };

  return (
    <main
      dir={isRtl ? "rtl" : "ltr"}
      lang={lang}
      className="min-h-[100dvh] w-full bg-[#EFEAE4] text-[#161514] flex flex-col items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-md space-y-5">
        {/* Language Switcher Pill */}
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#161514] shadow-sm border border-[#161514]/10">
            <Gift className="h-3.5 w-3.5 text-[#F85B04]" />
            <span>{copy.badge}</span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full bg-white p-1 shadow-sm border border-[#161514]/10">
            <Globe className="h-3.5 w-3.5 text-[#161514]/60 ms-1.5" />
            {(["ar", "fr", "es"] as Locale[]).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`min-h-[32px] px-2.5 rounded-full text-xs font-bold uppercase transition-colors ${
                  lang === l
                    ? "bg-[#161514] text-white"
                    : "text-[#161514]/70 hover:text-[#161514]"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        {/* Main Card */}
        <section className="rounded-3xl bg-white p-6 sm:p-7 shadow-[0_18px_45px_-20px_rgba(22,21,20,0.18)] border border-[#161514]/10 space-y-5">
          <div className="space-y-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F85B04]/10 text-[#F85B04]">
              <Sparkles className="h-6 w-6" />
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#161514] tracking-tight">
              {copy.title}
            </h1>
            <p className="text-sm text-[#161514]/70 leading-relaxed">
              {copy.subtitle}
            </p>
          </div>

          {/* Generic Benefits (Zero Store Leakage) */}
          <ul className="space-y-2 rounded-2xl bg-[#EFEAE4]/60 p-4 text-xs sm:text-sm text-[#161514]/85">
            <li className="flex items-start gap-2.5">
              <UserCheck className="h-4 w-4 text-[#F85B04] shrink-0 mt-0.5" />
              <span>{copy.benefit1}</span>
            </li>
            <li className="flex items-start gap-2.5">
              <UserCheck className="h-4 w-4 text-[#F85B04] shrink-0 mt-0.5" />
              <span>{copy.benefit2}</span>
            </li>
            <li className="flex items-start gap-2.5">
              <UserCheck className="h-4 w-4 text-[#F85B04] shrink-0 mt-0.5" />
              <span>{copy.benefit3}</span>
            </li>
          </ul>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="invite-name"
                className="block text-sm font-bold text-[#161514]"
              >
                {copy.nameLabel}
              </label>
              <input
                id="invite-name"
                type="text"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={copy.namePlaceholder}
                autoComplete="name"
                className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] placeholder:text-[#161514]/40 focus:border-[#F85B04] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="invite-phone"
                className="block text-sm font-bold text-[#161514]"
              >
                {copy.phoneLabel}
              </label>
              <input
                id="invite-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                required
                maxLength={22}
                value={phone}
                onChange={(e) => {
                  setPhone(formatPhoneInputValue(e.target.value));
                  if (error) setError(null);
                }}
                placeholder={copy.phonePlaceholder}
                autoComplete="tel"
                className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base font-medium text-[#161514] placeholder:text-[#161514]/40 focus:border-[#F85B04] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[50px] rounded-2xl bg-[#F85B04] px-5 py-3 text-base font-extrabold text-white shadow-lg shadow-[#F85B04]/25 hover:bg-[#e05203] active:scale-[0.99] disabled:opacity-60 transition-[transform,background-color] flex items-center justify-center gap-2"
            >
              <span>{submitting ? copy.submitting : copy.submit}</span>
              {isRtl ? (
                <ArrowLeft className="h-5 w-5" />
              ) : (
                <ArrowRight className="h-5 w-5" />
              )}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
