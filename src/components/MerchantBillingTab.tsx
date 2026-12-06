"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Receipt,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Download,
  MessageCircle,
  Calendar,
  Loader2,
  RefreshCw,
  Gift,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  Smartphone,
} from "lucide-react";
import type {
  BillingInvoiceDto,
  MerchantBillingProfileDto,
} from "@/lib/billing";
import { downloadCorporateInvoicePdf } from "@/lib/invoice-pdf";

const WALINK_SUPPORT_WHATSAPP = "212661848790";
const PAID_PAGE_SIZE = 5;

interface MerchantBillingTabProps {
  slug: string;
  locale: "ar" | "fr" | "es";
  onBillingLocked?: () => void;
  onUnpaidCountChange?: (count: number) => void;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysEqual(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const view = new Uint8Array(a);
  if (view.length !== b.length) return false;
  for (let i = 0; i < view.length; i += 1) {
    if (view[i] !== b[i]) return false;
  }
  return true;
}

function formatMad(amount: number): string {
  return `${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} DH`;
}

export default function MerchantBillingTab({
  slug,
  locale,
  onBillingLocked,
  onUnpaidCountChange,
}: MerchantBillingTabProps) {
  const [profile, setProfile] = useState<MerchantBillingProfileDto | null>(null);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushEnabled, setPushEnabled] = useState<boolean>(false);
  const [pushSupported, setPushSupported] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [enablingPush, setEnablingPush] = useState<boolean>(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [paidPage, setPaidPage] = useState<number>(1);

  const subscribeOwnerDevice = useCallback(
    async (publicKey: string, silent: boolean): Promise<boolean> => {
      if (
        typeof window === "undefined" ||
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        setPushSupported(false);
        return false;
      }

      try {
        if (!silent && Notification.permission === "default") {
          const perm = await Notification.requestPermission();
          if (perm !== "granted") {
            setPushFeedback(
              locale === "fr"
                ? "Veuillez autoriser les notifications dans les réglages de votre téléphone."
                : locale === "es"
                  ? "Por favor, permite las notificaciones en los ajustes de tu teléfono."
                  : "يرجى السماح بالإشعارات من إعدادات الهاتف لتصلك الفواتير فوراً."
            );
            return false;
          }
        } else if (Notification.permission !== "granted") {
          return false;
        }

        const registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        await navigator.serviceWorker.ready;

        const expectedKey = urlBase64ToUint8Array(publicKey);
        let sub = await registration.pushManager.getSubscription();

        if (sub && !keysEqual(sub.options?.applicationServerKey ?? null, expectedKey)) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }

        if (!sub) {
          const keyBuffer = expectedKey.buffer.slice(
            expectedKey.byteOffset,
            expectedKey.byteOffset + expectedKey.byteLength
          ) as ArrayBuffer;
          sub = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBuffer,
          });
        }

        const res = await fetch(`/api/m/${encodeURIComponent(slug)}/push-subscribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subscription: sub.toJSON(),
            locale,
          }),
          signal: AbortSignal.timeout(10000),
        });

        if (res.status === 403) {
          const errBody = (await res.json().catch(() => ({}))) as { code?: string };
          if (errBody.code === "BILLING_LOCKED" && onBillingLocked) {
            onBillingLocked();
          }
          return false;
        }

        if (!res.ok) return false;

        setPushEnabled(true);
        if (!silent) {
          setPushFeedback(
            locale === "fr"
              ? "Notifications de factures activées sur cet appareil !"
              : locale === "es"
                ? "¡Notificaciones de facturas activadas en este dispositivo!"
                : "تم تفعيل إشعارات الفواتير على هاتفك بنجاح!"
          );
        }
        return true;
      } catch (err) {
        if (!silent) {
          console.warn("[MerchantBillingTab] Push subscribe warning:", err);
          setPushFeedback(
            locale === "fr"
              ? "Impossible d'activer les notifications sur ce navigateur. Ajoutez le magasin à l'écran d'accueil."
              : locale === "es"
                ? "No se pudieron activar las notificaciones aquí. Añade la tienda a la pantalla de inicio."
                : "تعذر تفعيل الإشعارات هنا. تأكد من إضافة صفحة المتجر إلى الشاشة الرئيسية للهاتف."
          );
        }
        return false;
      }
    },
    [slug, locale, onBillingLocked]
  );

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/m/${encodeURIComponent(slug)}/billing`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

      if (res.status === 403) {
        const errBody = (await res.json().catch(() => ({}))) as {
          code?: string;
          error?: string;
        };
        if (errBody.code === "BILLING_LOCKED" && onBillingLocked) {
          onBillingLocked();
          return;
        }
        throw new Error(errBody.error || "غير مصرح بعرض الفواتير");
      }

      if (!res.ok) {
        throw new Error(
          locale === "fr"
            ? "Impossible de charger les factures"
            : locale === "es"
              ? "No se pudieron cargar las facturas"
              : "تعذر تحميل الفواتير حالياً"
        );
      }

      const data = (await res.json()) as {
        profile: MerchantBillingProfileDto;
        pushEnabled: boolean;
        vapidPublicKey: string | null;
      };

      setProfile(data.profile);
      setPushEnabled(Boolean(data.pushEnabled));
      setVapidPublicKey(data.vapidPublicKey || null);
      if (onUnpaidCountChange) {
        onUnpaidCountChange(data.profile.unpaidCount);
      }

      // Silently sync push subscription if already granted and store is not free
      if (
        !data.profile.isFree &&
        data.vapidPublicKey &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        void subscribeOwnerDevice(data.vapidPublicKey, true);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : locale === "fr"
            ? "Erreur lors du chargement des factures"
            : locale === "es"
              ? "Error al cargar las facturas"
              : "حدث خطأ أثناء تحميل الفواتير"
      );
    } finally {
      setLoading(false);
    }
  }, [slug, locale, onBillingLocked, onUnpaidCountChange, subscribeOwnerDevice]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setPushSupported("serviceWorker" in navigator && "PushManager" in window);
    }
    void loadBilling();
  }, [loadBilling]);

  const handleEnablePushClick = async () => {
    if (!vapidPublicKey || enablingPush) return;
    setEnablingPush(true);
    setPushFeedback(null);
    try {
      await subscribeOwnerDevice(vapidPublicKey, false);
    } finally {
      setEnablingPush(false);
    }
  };

  const handleDownloadPdf = async (invoice: BillingInvoiceDto) => {
    if (!profile || downloadingId) return;
    setDownloadingId(invoice.id);
    try {
      await downloadCorporateInvoicePdf(profile, invoice);
    } catch (err) {
      console.warn("Merchant invoice PDF download error:", err);
    } finally {
      setDownloadingId(null);
    }
  };

  const buildSupportWhatsAppUrl = (
    merchantProfile: MerchantBillingProfileDto,
    invoice: BillingInvoiceDto
  ): string => {
    const amountStr = `${Number(invoice.totalAmount).toFixed(2)} MAD`;
    const msg =
      locale === "fr"
        ? `Bonjour équipe Walink, je souhaite régler la facture N° ${invoice.invoiceNumber} de mon commerce "${merchantProfile.name}" (période du ${invoice.periodStartLabel} au ${invoice.periodEndLabel}) — Montant : ${amountStr}.`
        : locale === "es"
          ? `Hola equipo de Walink, deseo abonar la factura N° ${invoice.invoiceNumber} de mi comercio "${merchantProfile.name}" (período del ${invoice.periodStartLabel} al ${invoice.periodEndLabel}) — Importe: ${amountStr}.`
          : `مرحباً فريق Walink، أرغب في تسوية الفاتورة رقم ${invoice.invoiceNumber} الخاصة بمتجر "${merchantProfile.name}" (الفترة من ${invoice.periodStartLabel} إلى ${invoice.periodEndLabel}) — المبلغ: ${amountStr}.`;
    return `https://wa.me/${WALINK_SUPPORT_WHATSAPP}?text=${encodeURIComponent(msg)}`;
  };

  if (loading) {
    return (
      <div className="bg-white rounded-3xl border border-[#161514]/10 p-8 text-center space-y-3 shadow-sm">
        <Loader2 className="w-7 h-7 text-[#F85B04] animate-spin mx-auto" />
        <p className="text-xs font-semibold text-[#161514]/65">
          {locale === "fr"
            ? "Chargement de vos factures..."
            : locale === "es"
              ? "Cargando tus facturas..."
              : "جاري تحميل الفواتير..."}
        </p>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 p-6 text-center space-y-3 shadow-sm">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto" />
        <p className="text-xs font-bold text-rose-700">{error || "تعذر تحميل الفواتير"}</p>
        <button
          type="button"
          onClick={() => void loadBilling()}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#161514] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>
            {locale === "fr" ? "Réessayer" : locale === "es" ? "Reintentar" : "إعادة المحاولة"}
          </span>
        </button>
      </div>
    );
  }

  const paidInvoices = profile.paidInvoices;
  const totalPaidPages = Math.max(1, Math.ceil(paidInvoices.length / PAID_PAGE_SIZE));
  const safePaidPage = Math.min(paidPage, totalPaidPages);
  const paginatedPaid = paidInvoices.slice(
    (safePaidPage - 1) * PAID_PAGE_SIZE,
    safePaidPage * PAID_PAGE_SIZE
  );

  return (
    <div className="space-y-4 pb-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-[#F85B04]/10 border border-[#F85B04]/25 text-[#DA5004] flex items-center justify-center shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#161514] truncate">
              {locale === "fr"
                ? "Factures & Abonnement"
                : locale === "es"
                  ? "Facturas y Suscripción"
                  : "الفواتير والاشتراك"}
            </h2>
            <p className="text-[11px] text-[#161514]/65 truncate">
              {locale === "fr"
                ? "Suivi des factures réglées et en attente"
                : locale === "es"
                  ? "Seguimiento de facturas pagadas y pendientes"
                  : "متابعة الفواتير المؤداة وغير المؤداة وتحميلها PDF"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadBilling()}
          aria-label={locale === "fr" ? "Actualiser" : locale === "es" ? "Actualizar" : "تحديث"}
          className="min-h-[44px] min-w-[44px] rounded-2xl bg-white border border-[#161514]/15 text-[#161514] flex items-center justify-center shadow-sm hover:bg-[#EFEAE4] transition cursor-pointer shrink-0"
        >
          <RefreshCw className="w-4 h-4 text-[#F85B04]" />
        </button>
      </div>

      {/* Free Account State */}
      {profile.isFree ? (
        <div className="bg-white rounded-3xl border border-violet-200 p-6 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-violet-50 border border-violet-200 text-violet-600 mx-auto flex items-center justify-center">
            <Gift className="w-6 h-6" />
          </div>
          <h3 className="text-base font-extrabold text-[#161514]">
            {locale === "fr"
              ? "✨ Votre abonnement est gratuit actuellement"
              : locale === "es"
                ? "✨ Tu suscripción es gratuita actualmente"
                : "✨ اشتراكك مجاني حالياً — لا توجد فواتير مستحقة"}
          </h3>
          <p className="text-xs text-[#161514]/65 leading-relaxed">
            {locale === "fr"
              ? "Aucune facture n'est due pour votre commerce."
              : locale === "es"
                ? "No hay facturas pendientes para tu comercio."
                : "حساب متجرك معفى حالياً من الفوترة الشهرية. استمتع بجميع المزايا بكل راحة."}
          </p>
        </div>
      ) : (
        <>
          {/* Home Screen PWA Push Notification Activation Banner */}
          <div className="bg-white rounded-3xl border border-[#161514]/10 p-4 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    pushEnabled
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-[#F85B04]/10 text-[#DA5004] border border-[#F85B04]/25"
                  }`}
                >
                  {pushEnabled ? (
                    <BellRing className="w-4 h-4" />
                  ) : (
                    <Bell className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-[#161514]">
                    {pushEnabled
                      ? locale === "fr"
                        ? "Alertes de factures activées"
                        : locale === "es"
                          ? "Alertas de facturas activadas"
                          : "إشعارات الفواتير مفعّلة على هاتفك"
                      : locale === "fr"
                        ? "Recevez une alerte dès qu'une facture est prête"
                        : locale === "es"
                          ? "Recibe un aviso al emitirse cada factura"
                          : "فعّل إشعارات الفواتير على شاشة الهاتف"}
                  </p>
                  <p className="text-[11px] text-[#161514]/65 leading-relaxed">
                    {pushSupported
                      ? locale === "fr"
                        ? "Notification directe sur votre écran d'accueil dès la fin du cycle mensuel."
                        : locale === "es"
                          ? "Notificación directa en tu pantalla de inicio al cierre de cada mes."
                          : "يصلك إشعار مباشر فور صدور فاتورتك الشهرية لمتابعتها بسهولة."
                      : locale === "fr"
                        ? "Sur iPhone, ajoutez d'abord la page du magasin à l'écran d'accueil (Partager → Sur l'écran d'accueil) puis activez les alertes."
                        : locale === "es"
                          ? "En iPhone, añade primero la página de la tienda a la pantalla de inicio para activar los avisos."
                          : "على iPhone، أضف صفحة المتجر إلى الشاشة الرئيسية أولاً (مشاركة ← إضافة إلى الشاشة الرئيسية) لتفعيل الإشعارات."}
                  </p>
                </div>
              </div>

              {pushSupported && !pushEnabled && vapidPublicKey && (
                <button
                  type="button"
                  disabled={enablingPush}
                  onClick={handleEnablePushClick}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F85B04] hover:bg-[#E25102] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {enablingPush ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Smartphone className="w-4 h-4" />
                  )}
                  <span>
                    {locale === "fr"
                      ? "Activer"
                      : locale === "es"
                        ? "Activar"
                        : "تفعيل"}
                  </span>
                </button>
              )}
            </div>

            {pushFeedback && (
              <p className="text-[11px] font-semibold text-[#DA5004] bg-[#F85B04]/10 px-3 py-2 rounded-xl">
                {pushFeedback}
              </p>
            )}
          </div>

          {/* Active Monthly Cycle Progress */}
          <div className="bg-white rounded-3xl border border-[#161514]/10 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#161514] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#F85B04] shrink-0" />
                <span>
                  {locale === "fr"
                    ? `Cycle en cours (#${profile.activeCycle.cycleNumber})`
                    : locale === "es"
                      ? `Ciclo actual (#${profile.activeCycle.cycleNumber})`
                      : `الدورة الشهرية الجارية (#${profile.activeCycle.cycleNumber})`}
                </span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#EFEAE4] text-[#DA5004] font-bold font-mono text-[11px]">
                {locale === "fr"
                  ? `${profile.activeCycle.remainingDays}j restants`
                  : locale === "es"
                    ? `${profile.activeCycle.remainingDays}d restantes`
                    : `متبقي ${profile.activeCycle.remainingDays} يوم`}
              </span>
            </div>

            <p className="text-xs text-[#161514]/65 font-mono" dir="ltr">
              {profile.activeCycle.periodStartLabel} → {profile.activeCycle.periodEndLabel}
            </p>

            <div className="w-full h-2.5 rounded-full bg-[#EFEAE4] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#F9742A] to-[#F85B04]"
                style={{ width: `${profile.activeCycle.progressPercent}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#161514]/65">
              <span>
                {locale === "fr" ? "Abonnement :" : locale === "es" ? "Suscripción:" : "الاشتراك:"}{" "}
                <strong className="font-mono text-[#161514]">
                  {formatMad(profile.activeCycle.projectedSubscriptionFee)}
                </strong>
              </span>
              <span>
                {locale === "fr" ? "Opérations :" : locale === "es" ? "Operaciones:" : "النقاط:"}{" "}
                <strong className="font-mono text-[#161514]">
                  {profile.activeCycle.pointsUsed} ({formatMad(profile.activeCycle.estimatedPointsFee)})
                </strong>
              </span>
            </div>
          </div>

          {/* Unpaid Invoices */}
          <section className="bg-white rounded-3xl border border-[#161514]/10 p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
                <Clock className="w-4 h-4 text-rose-600" />
                <span>
                  {locale === "fr"
                    ? `Factures impayées (${profile.unpaidInvoices.length})`
                    : locale === "es"
                      ? `Facturas pendientes (${profile.unpaidInvoices.length})`
                      : `الفواتير غير المؤداة (${profile.unpaidInvoices.length})`}
                </span>
              </h3>
              {profile.unpaidTotal > 0 && (
                <span
                  dir="ltr"
                  className="text-xs font-extrabold font-mono text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-xl"
                >
                  {formatMad(profile.unpaidTotal)}
                </span>
              )}
            </div>

            {profile.unpaidInvoices.length === 0 ? (
              <div className="p-5 rounded-2xl bg-[#EFEAE4]/60 text-center space-y-1">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                <p className="text-xs font-bold text-[#161514]">
                  {locale === "fr"
                    ? "Aucune facture en attente !"
                    : locale === "es"
                      ? "¡Sin facturas pendientes!"
                      : "لا توجد فواتير غير مؤداة حالياً"}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {profile.unpaidInvoices.map((inv) => (
                  <article
                    key={inv.id}
                    className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50/30 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          dir="ltr"
                          className="text-xs font-mono font-extrabold text-[#161514] block"
                        >
                          {inv.invoiceNumber}
                        </span>
                        <span
                          dir="ltr"
                          className="text-[11px] font-mono text-[#161514]/65 block"
                        >
                          {inv.periodStartLabel} → {inv.periodEndLabel}
                        </span>
                      </div>
                      <span
                        dir="ltr"
                        className="text-base font-extrabold font-mono text-[#DA5004] shrink-0"
                      >
                        {formatMad(inv.totalAmount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#161514]/65 bg-white px-3 py-2 rounded-xl border border-[#161514]/10">
                      <span>
                        {locale === "fr" ? "Abonnement" : locale === "es" ? "Plan" : "الاشتراك"}:{" "}
                        <strong className="font-mono text-[#161514]">
                          {formatMad(inv.subscriptionFee)}
                        </strong>
                      </span>
                      {inv.installationFee > 0 && (
                        <span>
                          {locale === "fr" ? "Installation" : locale === "es" ? "Instalación" : "التثبيت"}:{" "}
                          <strong className="font-mono text-[#161514]">
                            {formatMad(inv.installationFee)}
                          </strong>
                        </span>
                      )}
                      <span>
                        {locale === "fr" ? "Opérations" : locale === "es" ? "Puntos" : "النقاط"} ({inv.pointsUsed}):{" "}
                        <strong className="font-mono text-[#161514]">
                          {formatMad(inv.pointsFee)}
                        </strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={downloadingId === inv.id}
                        onClick={() => void handleDownloadPdf(inv)}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                      >
                        {downloadingId === inv.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4 text-[#FA7F3B]" />
                        )}
                        <span>
                          {locale === "fr"
                            ? "Télécharger PDF"
                            : locale === "es"
                              ? "Descargar PDF"
                              : "تحميل الفاتورة PDF"}
                        </span>
                      </button>

                      <a
                        href={buildSupportWhatsAppUrl(profile, inv)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#008069] hover:bg-[#006D59] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>
                          {locale === "fr"
                            ? "Régler via WhatsApp"
                            : locale === "es"
                              ? "Pagar por WhatsApp"
                              : "الدفع / التواصل عبر واتساب"}
                        </span>
                      </a>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Paid Invoices History with Pagination */}
      <section className="bg-white rounded-3xl border border-[#161514]/10 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>
              {locale === "fr"
                ? `Factures payées (${paidInvoices.length})`
                : locale === "es"
                  ? `Facturas pagadas (${paidInvoices.length})`
                  : `الفواتير المؤداة (${paidInvoices.length})`}
            </span>
          </h3>
        </div>

        {paidInvoices.length === 0 ? (
          <p className="text-xs text-[#161514]/65 text-center py-4">
            {locale === "fr"
              ? "Aucune facture réglée pour le moment."
              : locale === "es"
                ? "Aún no hay facturas pagadas."
                : "لا توجد فواتير مؤداة مسجلة بعد."}
          </p>
        ) : (
          <>
            <div className="space-y-2.5">
              {paginatedPaid.map((inv) => (
                <article
                  key={inv.id}
                  className="p-3.5 rounded-2xl bg-[#EFEAE4]/60 border border-[#161514]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        dir="ltr"
                        className="text-xs font-mono font-extrabold text-[#161514]"
                      >
                        {inv.invoiceNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                        <CheckCircle2 className="w-3 h-3" />
                        {inv.paidAtLabel || "PAYÉE"}
                      </span>
                    </div>
                    <p dir="ltr" className="text-[11px] font-mono text-[#161514]/65">
                      {inv.periodStartLabel} → {inv.periodEndLabel}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5">
                    <span
                      dir="ltr"
                      className="text-sm font-extrabold font-mono text-emerald-700"
                    >
                      {formatMad(inv.totalAmount)}
                    </span>
                    <button
                      type="button"
                      disabled={downloadingId === inv.id}
                      onClick={() => void handleDownloadPdf(inv)}
                      className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#EFEAE4] border border-[#161514]/15 text-[#161514] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      {downloadingId === inv.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-[#F85B04]" />
                      )}
                      <span>PDF</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>

            {totalPaidPages > 1 && (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#161514]/10">
                <button
                  type="button"
                  disabled={safePaidPage <= 1}
                  onClick={() => setPaidPage((p) => Math.max(1, p - 1))}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] disabled:opacity-40 text-xs font-bold text-[#161514] flex items-center gap-1 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>{locale === "fr" ? "Préc." : locale === "es" ? "Ant." : "السابق"}</span>
                </button>
                <span className="text-xs font-mono font-bold text-[#161514]/65">
                  {safePaidPage} / {totalPaidPages}
                </span>
                <button
                  type="button"
                  disabled={safePaidPage >= totalPaidPages}
                  onClick={() => setPaidPage((p) => Math.min(totalPaidPages, p + 1))}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] disabled:opacity-40 text-xs font-bold text-[#161514] flex items-center gap-1 cursor-pointer"
                >
                  <span>{locale === "fr" ? "Suiv." : locale === "es" ? "Sig." : "التالي"}</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
