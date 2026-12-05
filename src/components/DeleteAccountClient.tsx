"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Trash2,
  ShieldCheck,
  Smartphone,
  Mail,
  MessageCircle,
  CheckCircle2,
  Clock,
  Copy,
  Check,
  ArrowLeft,
  ArrowRight,
  AlertTriangle,
} from "lucide-react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useI18n } from "@/lib/i18n/context";
import { formatPhoneInputValue } from "@/lib/utils";

interface DeletePageCopy {
  badge: string;
  headerTag: string;
  title: string;
  subtitle: string;
  appMetaLabel: string;
  method1Title: string;
  method1Desc: string;
  method1Steps: string[];
  method2Title: string;
  method2Desc: string;
  phoneLabel: string;
  phonePlaceholder: string;
  noteLabel: string;
  notePlaceholder: string;
  emailBtn: string;
  whatsappBtn: string;
  copyBtn: string;
  copiedBtn: string;
  directEmailLabel: string;
  dataTitle: string;
  dataDesc: string;
  deletedItems: string[];
  retentionTitle: string;
  retentionText: string;
  emailSubject: string;
  buildRequestBody: (phone: string, note: string) => string;
}

const COPY_MAP: Record<"ar" | "fr" | "es", DeletePageCopy> = {
  ar: {
    badge: "حذف الحساب والبيانات",
    headerTag: "DELETE ACCOUNT",
    title: "طلب حذف حساب Walink Wallet وبياناته نهائياً",
    subtitle:
      "هذه الصفحة الرسمية التابعة لمنصة Walink (Walink.ma) تتيح لمستخدمي تطبيق Walink Wallet حذف حساباتهم وجميع البيانات المرتبطة بهم نهائياً، سواء من داخل التطبيق أو عبر الويب حتى بعد إزالة التطبيق.",
    appMetaLabel: "التطبيق: Walink Wallet (ma.walink.wallet) • المطوّر: Walink.ma",
    method1Title: "الطريقة 1: الحذف الفوري من داخل التطبيق",
    method1Desc:
      "يمكنك حذف حسابك وجميع بطاقاتك بشكل فوري وتلقائي في أي وقت من داخل تطبيق Walink Wallet:",
    method1Steps: [
      "افتح تطبيق Walink Wallet وسجّل الدخول إلى محفظتك.",
      "انزل إلى أسفل شاشة بطاقة الولاء (أو الشاشة الرئيسية للمحفظة).",
      "اضغط على زر «حذف الحساب» (Delete Account).",
      "أكد الحذف النهائي — سيتم مسح حسابك وجميع بياناتك فوراً (0 أيام احتفاظ).",
    ],
    method2Title: "الطريقة 2: طلب الحذف عبر الويب (إذا قمت بإزالة التطبيق)",
    method2Desc:
      "أدخل رقم الهاتف المسجّل في تطبيق Walink Wallet لإرسال طلب حذف نهائي إلى فريق الخصوصية؛ ننفّذ الطلب خلال 48 ساعة كحد أقصى.",
    phoneLabel: "رقم الهاتف المسجّل في المحفظة *",
    phonePlaceholder: "06XXXXXXXX",
    noteLabel: "ملاحظة إضافية (اختياري)",
    notePlaceholder: "مثال: أرغب في حذف حسابي وجميع بطاقات الولاء المرتبطة به...",
    emailBtn: "إرسال الطلب عبر البريد الإلكتروني",
    whatsappBtn: "إرسال الطلب عبر واتساب الدعم",
    copyBtn: "نسخ نص الطلب",
    copiedBtn: "تم نسخ نص الطلب",
    directEmailLabel: "أو راسلنا مباشرة على:",
    dataTitle: "البيانات التي يتم حذفها نهائياً ومدة الاحتفاظ",
    dataDesc:
      "عند تأكيد حذف حساب Walink Wallet، نقوم بحذف جميع البيانات التالية نهائياً وبلا رجعة:",
    deletedItems: [
      "الهوية الرقمية للحساب (الاسم الكامل ورقم الهاتف المسجّل).",
      "جميع بطاقات الولاء المرتبطة برقم هاتفك في كافة المتاجر المشاركة.",
      "أرصدة الأختام، النقاط، الكاش باك، والمكافآت المتراكمة.",
      "سجل العمليات والزيارات بالكامل والإشعارات الشخصية.",
      "رموز الإشعارات الفورية للأجهزة (iOS APNs / Android FCM / Web Push) وجلسات الدخول.",
    ],
    retentionTitle: "مدة الاحتفاظ بعد الحذف: 0 أيام",
    retentionText:
      "الحذف من داخل التطبيق يتم فوراً. الطلبات المرسلة عبر الويب أو البريد الإلكتروني تُعالج خلال 48 ساعة كحد أقصى، ولا يتم الاحتفاظ بأي نسخ شخصية من بياناتك بعد تنفيذ الحذف.",
    emailSubject: "طلب حذف حساب Walink Wallet نهائياً",
    buildRequestBody: (phone: string, note: string) =>
      `مرحباً فريق Walink.ma،\n\nأطلب حذف حسابي في تطبيق Walink Wallet (ma.walink.wallet) وجميع البيانات المرتبطة به نهائياً.\n\nرقم الهاتف المسجّل: ${phone || "[أدخل رقم هاتفك]"}${note ? `\nملاحظة: ${note}` : ""}\n\nشكراً لكم.`,
  },
  fr: {
    badge: "Suppression du compte",
    headerTag: "DELETE ACCOUNT",
    title: "Demander la suppression de votre compte Walink Wallet",
    subtitle:
      "Cette page officielle de Walink (Walink.ma) permet aux utilisateurs de Walink Wallet de supprimer définitivement leur compte et toutes les données associées, directement dans l'application ou depuis le web même après désinstallation.",
    appMetaLabel: "Application : Walink Wallet (ma.walink.wallet) • Développeur : Walink.ma",
    method1Title: "Méthode 1 : Suppression immédiate dans l'application",
    method1Desc:
      "Vous pouvez supprimer votre compte instantanément à tout moment depuis l'application Walink Wallet :",
    method1Steps: [
      "Ouvrez l'application Walink Wallet et accédez à votre portefeuille.",
      "Faites défiler jusqu'en bas de votre carte fidélité (ou de l'écran d'accueil).",
      "Appuyez sur le bouton « Supprimer mon compte ».",
      "Confirmez la suppression définitive — vos données sont effacées immédiatement (0 jour de conservation).",
    ],
    method2Title: "Méthode 2 : Demande via le web (si vous avez désinstallé l'app)",
    method2Desc:
      "Indiquez le numéro de téléphone associé à votre compte Walink Wallet pour transmettre votre demande de suppression définitive. Traitement sous 48 heures maximum.",
    phoneLabel: "Numéro de téléphone enregistré *",
    phonePlaceholder: "06XXXXXXXX",
    noteLabel: "Note complémentaire (optionnel)",
    notePlaceholder: "Ex. : Je souhaite supprimer mon compte et toutes mes cartes fidélité...",
    emailBtn: "Envoyer la demande par e-mail",
    whatsappBtn: "Envoyer via WhatsApp Support",
    copyBtn: "Copier le texte de la demande",
    copiedBtn: "Texte copié",
    directEmailLabel: "Ou écrivez-nous directement à :",
    dataTitle: "Données supprimées et durée de conservation",
    dataDesc:
      "Lors de la suppression de votre compte Walink Wallet, toutes les données suivantes sont effacées définitivement :",
    deletedItems: [
      "Identité du compte (nom complet et numéro de téléphone enregistré).",
      "Toutes vos cartes de fidélité dans l'ensemble des commerces partenaires.",
      "Vos tampons, points, soldes cashback et récompenses cumulées.",
      "L'historique complet de vos transactions, visites et notifications personnelles.",
      "Les jetons de notifications push (iOS APNs / Android FCM / Web Push) et sessions actives.",
    ],
    retentionTitle: "Conservation après suppression : 0 jour",
    retentionText:
      "La suppression dans l'application est immédiate. Les demandes envoyées par e-mail ou via le web sont traitées sous 48 heures maximum, sans aucune conservation résiduelle de vos données personnelles.",
    emailSubject: "Demande de suppression définitive du compte Walink Wallet",
    buildRequestBody: (phone: string, note: string) =>
      `Bonjour l'équipe Walink.ma,\n\nJe demande la suppression définitive de mon compte Walink Wallet (ma.walink.wallet) ainsi que de toutes les données associées.\n\nNuméro de téléphone enregistré : ${phone || "[Votre numéro]"}${note ? `\nNote : ${note}` : ""}\n\nMerci.`,
  },
  es: {
    badge: "Eliminación de cuenta",
    headerTag: "DELETE ACCOUNT",
    title: "Solicitar la eliminación de tu cuenta Walink Wallet",
    subtitle:
      "Esta página oficial de Walink (Walink.ma) permite a los usuarios de Walink Wallet eliminar permanentemente su cuenta y todos los datos asociados, tanto dentro de la aplicación como desde la web incluso tras desinstalarla.",
    appMetaLabel: "Aplicación: Walink Wallet (ma.walink.wallet) • Desarrollador: Walink.ma",
    method1Title: "Método 1: Eliminación inmediata dentro de la app",
    method1Desc:
      "Puedes eliminar tu cuenta y todas tus tarjetas al instante en cualquier momento desde Walink Wallet:",
    method1Steps: [
      "Abre la aplicación Walink Wallet e inicia sesión en tu cartera.",
      "Desplázate hasta la parte inferior de tu tarjeta de fidelidad (o pantalla principal).",
      "Pulsa el botón « Eliminar mi cuenta ».",
      "Confirma la eliminación definitiva — tus datos se borran de inmediato (0 días de retención).",
    ],
    method2Title: "Método 2: Solicitud web (si desinstalaste la app)",
    method2Desc:
      "Introduce el número de teléfono registrado en Walink Wallet para enviar tu solicitud de eliminación definitiva. La procesamos en un máximo de 48 horas.",
    phoneLabel: "Número de teléfono registrado *",
    phonePlaceholder: "06XXXXXXXX",
    noteLabel: "Nota adicional (opcional)",
    notePlaceholder: "Ej.: Deseo eliminar mi cuenta y todas mis tarjetas de fidelidad...",
    emailBtn: "Enviar solicitud por correo",
    whatsappBtn: "Enviar por WhatsApp Soporte",
    copyBtn: "Copiar texto de solicitud",
    copiedBtn: "Texto copiado",
    directEmailLabel: "O escríbenos directamente a:",
    dataTitle: "Datos eliminados y periodo de retención",
    dataDesc:
      "Al confirmar la eliminación de tu cuenta Walink Wallet, se borran permanentemente los siguientes datos:",
    deletedItems: [
      "Identidad de la cuenta (nombre completo y número de teléfono registrado).",
      "Todas tus tarjetas de fidelidad en todos los comercios asociados.",
      "Sellos, puntos, saldos cashback y recompensas acumuladas.",
      "Historial completo de transacciones, visitas y notificaciones personales.",
      "Tokens de notificaciones push (iOS APNs / Android FCM / Web Push) y sesiones activas.",
    ],
    retentionTitle: "Retención tras la eliminación: 0 días",
    retentionText:
      "La eliminación desde la app es instantánea. Las solicitudes enviadas por web o correo se completan en un plazo máximo de 48 horas, sin retener datos personales posteriores.",
    emailSubject: "Solicitud de eliminación definitiva de cuenta Walink Wallet",
    buildRequestBody: (phone: string, note: string) =>
      `Hola equipo de Walink.ma,\n\nSolicito la eliminación definitiva de mi cuenta Walink Wallet (ma.walink.wallet) y de todos los datos asociados.\n\nTeléfono registrado: ${phone || "[Tu teléfono]"}${note ? `\nNota: ${note}` : ""}\n\nGracias.`,
  },
};

export default function DeleteAccountClient() {
  const { locale, isRTL, t } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const content = COPY_MAP[locale] ?? COPY_MAP.ar;

  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  const requestBody = content.buildRequestBody(phone.trim(), note.trim());
  const mailtoHref = `mailto:support@walink.ma?subject=${encodeURIComponent(
    content.emailSubject
  )}&body=${encodeURIComponent(requestBody)}`;
  const whatsappHref = `https://wa.me/212661848790?text=${encodeURIComponent(
    requestBody
  )}`;

  const handleCopyRequest = async () => {
    try {
      await navigator.clipboard.writeText(requestBody);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-screen bg-[#EFEAE4] text-[#161514] flex flex-col font-arabic selection:bg-[#F85B04] selection:text-white"
    >
      {/* Header */}
      <header className="sticky top-0 z-40 w-full border-b border-[#161514]/10 bg-white/95 backdrop-blur-md shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2.5 group min-h-[44px] min-w-0">
            <Image
              src="/logo-mark.png"
              alt="Walink Logo"
              width={36}
              height={36}
              className="w-9 h-9 rounded-xl object-contain shadow-sm group-hover:scale-105 transition-transform shrink-0"
            />
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-base tracking-tight text-[#161514] flex items-center gap-1.5">
                Walink{" "}
                <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-red-500/10 text-red-700 font-mono">
                  {content.headerTag}
                </span>
              </span>
              <span className="text-[10px] text-[#161514]/60 font-medium hidden sm:inline truncate">
                {content.badge}
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link
              href="/"
              className="text-xs font-semibold text-[#161514]/70 hover:text-[#DA5004] px-3 py-2 min-h-[44px] rounded-xl hover:bg-[#EFEAE4] transition-colors flex items-center gap-1.5"
            >
              <span>{t.footer.homeLink}</span>
              <ArrowIcon className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
            <div className="h-4 w-px bg-[#161514]/10" />
            <LanguageSwitcher size="sm" variant="light" />
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="bg-gradient-to-b from-white to-[#EFEAE4] pt-10 pb-10 border-b border-[#161514]/10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
            <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{content.badge}</span>
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold text-[#161514] tracking-tight">
            {content.title}
          </h1>

          <p className="text-xs sm:text-sm text-[#161514]/70 max-w-2xl mx-auto leading-relaxed">
            {content.subtitle}
          </p>

          <div className="pt-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-[#161514]/10 text-[11px] font-mono text-[#161514]/75 shadow-sm">
              <ShieldCheck className="w-3.5 h-3.5 text-[#F85B04] shrink-0" aria-hidden="true" />
              <span>{content.appMetaLabel}</span>
            </span>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl mx-auto px-4 sm:px-6 py-10 w-full space-y-6">
        {/* Method 1: Instant In-App Deletion */}
        <section className="bg-white rounded-3xl p-6 sm:p-8 border border-[#161514]/10 shadow-sm space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#F85B04]/10 flex items-center justify-center text-[#DA5004] shrink-0">
              <Smartphone className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#161514]">
              {content.method1Title}
            </h2>
          </div>

          <p className="text-xs sm:text-sm text-[#161514]/70 leading-relaxed">
            {content.method1Desc}
          </p>

          <ol className="space-y-2.5 pt-1 text-xs sm:text-sm text-[#161514]/80">
            {content.method1Steps.map((step, idx) => (
              <li key={idx} className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#161514] text-white text-[11px] font-mono font-bold tabular-nums flex items-center justify-center shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <span className="leading-relaxed">{step}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Method 2: Web Request Form */}
        <section className="bg-white rounded-3xl p-6 sm:p-8 border border-[#161514]/10 shadow-sm space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-700 shrink-0">
              <Mail className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#161514]">
              {content.method2Title}
            </h2>
          </div>

          <p className="text-xs sm:text-sm text-[#161514]/70 leading-relaxed">
            {content.method2Desc}
          </p>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-phone"
                className="block text-xs font-bold text-[#161514]"
              >
                {content.phoneLabel}
              </label>
              <input
                id="delete-account-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                maxLength={22}
                value={phone}
                onChange={(e) => setPhone(formatPhoneInputValue(e.target.value))}
                placeholder={content.phonePlaceholder}
                className="w-full min-h-[48px] rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-note"
                className="block text-xs font-bold text-[#161514]"
              >
                {content.noteLabel}
              </label>
              <textarea
                id="delete-account-note"
                rows={3}
                maxLength={400}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={content.notePlaceholder}
                className="w-full rounded-2xl border border-[#161514]/15 bg-[#EFEAE4]/35 px-4 py-3 text-base text-[#161514] focus:border-[#F85B04] focus:bg-white focus:outline-none resize-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <a
                href={mailtoHref}
                className="min-h-[48px] px-5 py-3 rounded-2xl bg-[#F85B04] hover:bg-[#E05203] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md shadow-[#F85B04]/25 transition-colors cursor-pointer"
              >
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{content.emailBtn}</span>
              </a>

              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] px-5 py-3 rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{content.whatsappBtn}</span>
              </a>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-[#161514]/10">
              <p className="text-xs text-[#161514]/70">
                {content.directEmailLabel}{" "}
                <a
                  href="mailto:support@walink.ma"
                  className="font-mono font-bold text-[#DA5004] underline hover:text-[#161514]"
                >
                  support@walink.ma
                </a>
              </p>

              <button
                type="button"
                onClick={handleCopyRequest}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-xs font-bold inline-flex items-center justify-center gap-1.5 border border-[#161514]/12 transition-colors cursor-pointer shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>{content.copiedBtn}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{content.copyBtn}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Data Deleted & Retention */}
        <section className="bg-white rounded-3xl p-6 sm:p-8 border border-[#161514]/10 shadow-sm space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-700 shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#161514]">
              {content.dataTitle}
            </h2>
          </div>

          <p className="text-xs sm:text-sm text-[#161514]/70 leading-relaxed">
            {content.dataDesc}
          </p>

          <ul className="space-y-2.5 pt-1 text-xs sm:text-sm text-[#161514]/80">
            {content.deletedItems.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2.5">
                <CheckCircle2
                  className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 p-4 flex items-start gap-3">
            <Clock className="w-5 h-5 text-[#DA5004] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="text-xs sm:text-sm font-extrabold text-[#161514]">
                {content.retentionTitle}
              </h3>
              <p className="text-xs text-[#161514]/70 leading-relaxed">
                {content.retentionText}
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10 bg-[#161514] py-10 text-center text-xs text-white/65 space-y-4">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>
            © {new Date().getFullYear()} Walink (walink.ma) • {t.footer.copyright}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 text-white/70">
            <Link href="/" className="hover:text-[#FA7F3B] transition-colors py-1">
              {t.footer.homeLink}
            </Link>
            <span>•</span>
            <Link
              href={`/privacy?lang=${locale}`}
              className="hover:text-[#FA7F3B] transition-colors py-1"
            >
              {t.footer.privacyLink}
            </Link>
            <span>•</span>
            <Link
              href={`/support?lang=${locale}`}
              className="hover:text-[#FA7F3B] transition-colors py-1"
            >
              {t.footer.supportLink}
            </Link>
            <span>•</span>
            <Link
              href={`/terms?lang=${locale}`}
              className="hover:text-[#FA7F3B] transition-colors py-1"
            >
              {t.footer.termsLink}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
