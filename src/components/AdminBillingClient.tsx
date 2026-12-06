"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Receipt,
  CheckCircle2,
  Clock,
  Coins,
  Search,
  MessageSquare,
  Calendar,
  Building2,
  Loader2,
  Wrench,
  ExternalLink,
  RefreshCw,
  Download,
  Gift,
  ChevronRight,
  ChevronLeft,
  ArrowRight,
  Sparkles,
  AlertCircle,
  Check,
  Store,
  Lock,
  Unlock,
  X,
} from "lucide-react";
import type {
  BillingInvoiceDto,
  BillingOverviewDto,
  MerchantBillingProfileDto,
} from "@/lib/billing";
import {
  computeMonthlySubscriptionFee,
  INSTALLATION_FEE_MAD,
  type NormalizedMerchantPlan,
} from "@/lib/pricing";
import {
  downloadCorporateInvoicePdf,
  shareCorporateInvoiceViaWhatsApp,
} from "@/lib/invoice-pdf";

interface AdminBillingClientProps {
  initialOverview: BillingOverviewDto;
}

const PAID_PAGE_SIZE = 5;

function formatMadAr(amount: number): string {
  return `${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} DH`;
}

function getPlanBadgeLabel(plan: NormalizedMerchantPlan, branches: number): string {
  if (plan === "STARTER") return "Starter • 149 DH";
  if (plan === "MULTI") return `Multi (${Math.max(2, branches)} فروع)`;
  return "Growth • 199 DH";
}

export default function AdminBillingClient({
  initialOverview,
}: AdminBillingClientProps) {
  const [overview, setOverview] = useState<BillingOverviewDto>(initialOverview);
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [listFilter, setListFilter] = useState<"ALL" | "UNPAID" | "LOCKED" | "FREE" | "CLEAR">("ALL");
  const [lockConfirmMerchant, setLockConfirmMerchant] = useState<MerchantBillingProfileDto | null>(null);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>(
    initialOverview.merchants[0]?.merchantId || ""
  );
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<"UNPAID" | "PAID" | "PLAN">("UNPAID");
  const [paidPage, setPaidPage] = useState<number>(1);

  // Next-cycle subscription editor state
  const [draftPlan, setDraftPlan] = useState<NormalizedMerchantPlan>("GROWTH");
  const [draftBranches, setDraftBranches] = useState<number>(2);

  // Loading & feedback states
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const filteredMerchants = useMemo(() => {
    return overview.merchants.filter((m) => {
      if (listFilter === "UNPAID" && (m.isFree || m.unpaidCount === 0)) return false;
      if (listFilter === "LOCKED" && !m.isBillingLocked) return false;
      if (listFilter === "FREE" && !m.isFree) return false;
      if (listFilter === "CLEAR" && (m.isFree || m.unpaidCount > 0 || m.isBillingLocked)) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.slug.toLowerCase().includes(q) ||
          m.city.toLowerCase().includes(q) ||
          (m.phone || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview.merchants, listFilter, searchTerm]);

  const selectedMerchant: MerchantBillingProfileDto | null = useMemo(() => {
    const exact = overview.merchants.find((m) => m.merchantId === selectedMerchantId);
    if (exact) return exact;
    return filteredMerchants[0] || overview.merchants[0] || null;
  }, [overview.merchants, filteredMerchants, selectedMerchantId]);

  // Reset pagination & sync plan editor whenever switching merchants
  useEffect(() => {
    setPaidPage(1);
    if (!selectedMerchant) return;
    const effectivePlan = selectedMerchant.nextCyclePlan || selectedMerchant.currentPlan;
    const effectiveBranches =
      selectedMerchant.nextCycleBranches || selectedMerchant.currentBranches;
    setDraftPlan(effectivePlan);
    setDraftBranches(effectivePlan === "MULTI" ? Math.max(2, effectiveBranches) : 2);
  }, [selectedMerchant?.merchantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectMerchant = (merchantId: string) => {
    setSelectedMerchantId(merchantId);
    setPaidPage(1);
    setFeedback(null);
    setMobileShowDetail(true);
    setMobileTab("UNPAID");
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/billing", { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        throw new Error("تعذر تحديث بيانات الفوترة");
      }
      const data = (await res.json()) as BillingOverviewDto;
      setOverview(data);
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر تحديث بيانات الفوترة",
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  const runBillingPatch = async (
    payload: Record<string, unknown>,
    key: string
  ) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/billing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      const data = (await res.json()) as BillingOverviewDto & {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "تعذر حفظ التحديث");
      }
      setOverview({
        generatedAt: data.generatedAt,
        merchants: data.merchants,
        summary: data.summary,
      });
      if (data.message) {
        setFeedback({ type: "success", text: data.message });
      }
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "حدث خطأ غير متوقع",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFree = async (merchant: MerchantBillingProfileDto) => {
    await runBillingPatch(
      {
        action: "TOGGLE_FREE",
        merchantId: merchant.merchantId,
        isFree: !merchant.isFree,
      },
      `free:${merchant.merchantId}`
    );
  };

  const handleToggleLock = async (
    merchant: MerchantBillingProfileDto,
    nextLocked: boolean
  ) => {
    setLockConfirmMerchant(null);
    await runBillingPatch(
      {
        action: "TOGGLE_LOCK",
        merchantId: merchant.merchantId,
        isBillingLocked: nextLocked,
      },
      `lock:${merchant.merchantId}`
    );
  };

  const handleSaveNextPlan = async (merchant: MerchantBillingProfileDto) => {
    const branches = draftPlan === "MULTI" ? Math.max(2, draftBranches) : 1;
    await runBillingPatch(
      {
        action: "UPDATE_NEXT_PLAN",
        merchantId: merchant.merchantId,
        nextCyclePlan: draftPlan,
        nextCycleBranches: branches,
        effectiveCycle: merchant.activeCycle.cycleNumber + 1,
      },
      `plan:${merchant.merchantId}`
    );
  };

  const handleToggleInvoiceStatus = async (invoice: BillingInvoiceDto) => {
    const nextStatus = invoice.status === "PAID" ? "UNPAID" : "PAID";
    await runBillingPatch(
      {
        action: "UPDATE_INVOICE_STATUS",
        invoiceId: invoice.id,
        status: nextStatus,
      },
      `status:${invoice.id}`
    );
  };

  const handleToggleInstallation = async (invoice: BillingInvoiceDto) => {
    if (invoice.status === "PAID") return;
    await runBillingPatch(
      {
        action: "TOGGLE_INSTALLATION",
        invoiceId: invoice.id,
        installationFee: invoice.installationFee > 0 ? 0 : INSTALLATION_FEE_MAD,
      },
      `install:${invoice.id}`
    );
  };

  const handleDownloadPdf = async (
    merchant: MerchantBillingProfileDto,
    invoice: BillingInvoiceDto
  ) => {
    setBusyKey(`pdf:${invoice.id}`);
    setFeedback(null);
    try {
      const filename = await downloadCorporateInvoicePdf(merchant, invoice);
      setFeedback({
        type: "success",
        text: `تم تحميل الفاتورة بنجاح (${filename})`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر توليد ملف PDF",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleShareWhatsApp = async (
    merchant: MerchantBillingProfileDto,
    invoice: BillingInvoiceDto
  ) => {
    setBusyKey(`wa:${invoice.id}`);
    setFeedback(null);
    try {
      const mode = await shareCorporateInvoiceViaWhatsApp(merchant, invoice);
      setFeedback({
        type: "success",
        text:
          mode === "shared"
            ? "تم فتح نافذة مشاركة ملف الـ PDF بنجاح"
            : "تم تحميل ملف الـ PDF وفتح محادثة الواتساب لإرفاقه مباشرة",
      });
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر مشاركة الفاتورة عبر واتساب",
      });
    } finally {
      setBusyKey(null);
    }
  };

  // Pagination for paid invoices of selected merchant
  const paidInvoices = selectedMerchant?.paidInvoices || [];
  const totalPaidPages = Math.max(1, Math.ceil(paidInvoices.length / PAID_PAGE_SIZE));
  const safePaidPage = Math.min(paidPage, totalPaidPages);
  const paginatedPaidInvoices = paidInvoices.slice(
    (safePaidPage - 1) * PAID_PAGE_SIZE,
    safePaidPage * PAID_PAGE_SIZE
  );

  const previewDraftFee = computeMonthlySubscriptionFee(
    draftPlan,
    draftPlan === "MULTI" ? Math.max(2, draftBranches) : 1
  );

  const renderPlanSection = (merchant: MerchantBillingProfileDto) => (
    <section className="bg-white rounded-3xl border border-[#161514]/10 shadow-sm p-5 space-y-5">
      {/* Top Row: Store Title + Free Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#161514]/10">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-extrabold text-[#161514] truncate">
              {merchant.name}
            </h2>
            {merchant.isBillingLocked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                <Lock className="w-3 h-3" />
                مقفل
              </span>
            )}
            {merchant.isFree ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-violet-100 text-violet-800 border border-violet-200">
                <Gift className="w-3 h-3" />
                مجاني (معفى)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F85B04]/10 text-[#DA5004] border border-[#F85B04]/25">
                {getPlanBadgeLabel(merchant.currentPlan, merchant.currentBranches)}
              </span>
            )}
          </div>
          <p className="text-xs text-[#161514]/65 flex items-center gap-2 flex-wrap">
            <span>{merchant.city}</span>
            <span>•</span>
            <span dir="ltr" className="font-mono">
              /{merchant.slug}
            </span>
            <span>•</span>
            <span>تاريخ الاشتراك: {merchant.subscribedDateLabel}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={busyKey === `lock:${merchant.merchantId}`}
            onClick={() => {
              if (merchant.isBillingLocked) {
                handleToggleLock(merchant, false);
              } else {
                setLockConfirmMerchant(merchant);
              }
            }}
            className={`min-h-[44px] px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
              merchant.isBillingLocked
                ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                : "bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
            }`}
          >
            {busyKey === `lock:${merchant.merchantId}` ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : merchant.isBillingLocked ? (
              <Unlock className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            <span>{merchant.isBillingLocked ? "فتح المتجر" : "قفل المتجر"}</span>
          </button>

          <button
            type="button"
            disabled={busyKey === `free:${merchant.merchantId}`}
            onClick={() => handleToggleFree(merchant)}
            className={`min-h-[44px] px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
              merchant.isFree
                ? "bg-violet-600 hover:bg-violet-700 text-white shadow-sm"
                : "bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200"
            }`}
          >
            {busyKey === `free:${merchant.merchantId}` ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Gift className="w-4 h-4" />
            )}
            <span>{merchant.isFree ? "إلغاء المجاني" : "تعيين كمجاني"}</span>
          </button>

          <Link
            href={`/admin/merchants/${merchant.merchantId}`}
            className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514] text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>تعديل المتجر</span>
          </Link>
        </div>
      </div>

      {/* Locked Store Prominent Banner with 1-Click Unlock */}
      {merchant.isBillingLocked && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-900">
            <Lock className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">
                هذا المتجر مقفل حالياً — تم تسجيل خروج المالك وجميع الفروع
              </p>
              <p className="text-rose-800">
                تظهر للتاجر رسالة &quot;المرجو تسوية وضعيتكم&quot; ويُمنع تسجيل الدخول حتى يتم فتح المتجر.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busyKey === `lock:${merchant.merchantId}`}
            onClick={() => handleToggleLock(merchant, false)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shrink-0 cursor-pointer disabled:opacity-50"
          >
            {busyKey === `lock:${merchant.merchantId}` ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Unlock className="w-4 h-4" />
            )}
            <span>فتح المتجر الآن</span>
          </button>
        </div>
      )}

      {/* Active Monthly Anniversary Cycle Progress */}
      {merchant.isFree ? (
        <div className="p-4 rounded-2xl bg-violet-50 border border-violet-200 text-xs text-violet-900 flex items-start gap-3">
          <Gift className="w-5 h-5 text-violet-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">هذا المتجر في الوضع المجاني (لا يتم احتساب فواتير له)</p>
            <p className="text-violet-800 leading-relaxed">
              لن يتم توليد أي فواتير شهرية لهذا المتجر ولن يُحتسب ضمن المستحقات. عند إلغاء الوضع المجاني لاحقاً، تبدأ دورة الفوترة من يوم إعادة التفعيل دون أي أثر رجعي.
            </p>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-[#EFEAE4]/80 border border-[#161514]/10 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-[#161514]">
              <Calendar className="w-4 h-4 text-[#F85B04] shrink-0" />
              <span>
                الدورة الشهرية الجارية (#{merchant.activeCycle.cycleNumber}): من{" "}
                <span dir="ltr" className="font-mono">
                  {merchant.activeCycle.periodStartLabel}
                </span>{" "}
                إلى{" "}
                <span dir="ltr" className="font-mono">
                  {merchant.activeCycle.periodEndLabel}
                </span>
              </span>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#161514]/10 text-[#DA5004] font-bold font-mono text-[11px] self-start sm:self-auto">
              متبقي {merchant.activeCycle.remainingDays} يوم
            </span>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-2.5 rounded-full bg-white border border-[#161514]/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#F9742A] to-[#F85B04] transition-all duration-300"
              style={{ width: `${merchant.activeCycle.progressPercent}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#161514]/65">
            <span>
              تُصدر الفاتورة تلقائياً يوم{" "}
              <strong dir="ltr" className="font-mono text-[#161514]">
                {merchant.activeCycle.periodEndLabel}
              </strong>
            </span>
            <span className="flex items-center gap-3 font-mono">
              <span>
                النقاط الجارية:{" "}
                <strong className="text-[#161514]">
                  {merchant.activeCycle.pointsUsed}
                </strong>{" "}
                ({formatMadAr(merchant.activeCycle.estimatedPointsFee)})
              </span>
              <span>•</span>
              <span>
                الاشتراك:{" "}
                <strong className="text-[#161514]">
                  {formatMadAr(merchant.activeCycle.projectedSubscriptionFee)}
                </strong>
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Next-Cycle Subscription Editor */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#F85B04]" />
            <span>تعديل نوع الاشتراك للدورة الشهرية القادمة</span>
          </h3>
          {merchant.nextCyclePlan && (
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full self-start sm:self-auto">
              مجدول للدورة القادمة:{" "}
              {getPlanBadgeLabel(
                merchant.nextCyclePlan,
                merchant.nextCycleBranches || 1
              )}
            </span>
          )}
        </div>

        <p className="text-xs text-[#161514]/65">
          أي تعديل هنا يُطبّق تلقائياً على الدورة الشهرية القادمة فقط، دون تعديل الفواتير السابقة أو غير المسددة.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {(
            [
              {
                id: "STARTER" as const,
                title: "Starter",
                price: "149 DH / شهر",
                desc: "فرع واحد • بطاقة ولاء رقمية",
              },
              {
                id: "GROWTH" as const,
                title: "Growth",
                price: "199 DH / شهر",
                desc: "فرع واحد • رادار + تقييمات جوجل",
              },
              {
                id: "MULTI" as const,
                title: "Multi-Branches",
                price: "من 299 DH / شهر",
                desc: "199 DH + 100 DH لكل فرع إضافي",
              },
            ] as const
          ).map((tier) => {
            const active = draftPlan === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => setDraftPlan(tier.id)}
                className={`min-h-[44px] p-3.5 rounded-2xl border text-right transition cursor-pointer ${
                  active
                    ? "bg-[#F85B04]/10 border-[#F85B04] ring-1 ring-[#F85B04]"
                    : "bg-[#EFEAE4]/60 border-[#161514]/15 hover:bg-[#EFEAE4]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#161514]">
                    {tier.title}
                  </span>
                  {active && (
                    <span className="w-5 h-5 rounded-full bg-[#F85B04] text-white flex items-center justify-center">
                      <Check className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <p className="text-xs font-bold text-[#DA5004] font-mono mt-1">
                  {tier.price}
                </p>
                <p className="text-[11px] text-[#161514]/65 mt-0.5">{tier.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          {draftPlan === "MULTI" ? (
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="next-cycle-branches-input"
                className="text-xs font-semibold text-[#161514]"
              >
                عدد الفروع للدورة القادمة:
              </label>
              <input
                id="next-cycle-branches-input"
                type="number"
                min={2}
                max={50}
                value={draftBranches}
                onChange={(e) =>
                  setDraftBranches(Math.max(2, Math.min(50, Number(e.target.value) || 2)))
                }
                className="w-20 min-h-[44px] px-3 py-1.5 rounded-xl bg-[#EFEAE4] border border-[#161514]/15 text-base font-mono font-bold text-center text-[#161514]"
              />
              <span className="text-xs font-bold text-[#DA5004] font-mono">
                = {formatMadAr(previewDraftFee)}
              </span>
            </div>
          ) : (
            <div className="text-xs text-[#161514]/65">
              قيمة الاشتراك القادم:{" "}
              <strong className="text-[#161514] font-mono">
                {formatMadAr(previewDraftFee)}
              </strong>
            </div>
          )}

          <button
            type="button"
            disabled={busyKey === `plan:${merchant.merchantId}`}
            onClick={() => handleSaveNextPlan(merchant)}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
          >
            {busyKey === `plan:${merchant.merchantId}` ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#FA7F3B]" />
            )}
            <span>حفظ الاشتراك للدورة القادمة</span>
          </button>
        </div>
      </div>
    </section>
  );

  const renderInvoiceCard = (
    merchant: MerchantBillingProfileDto,
    invoice: BillingInvoiceDto
  ) => {
    const isPaid = invoice.status === "PAID";
    const isStatusBusy = busyKey === `status:${invoice.id}`;
    const isInstallBusy = busyKey === `install:${invoice.id}`;
    const isPdfBusy = busyKey === `pdf:${invoice.id}`;
    const isWaBusy = busyKey === `wa:${invoice.id}`;

    return (
      <article
        key={invoice.id}
        className={`p-4 rounded-2xl border transition space-y-3 ${
          isPaid
            ? "bg-[#EFEAE4]/50 border-[#161514]/10"
            : "bg-white border-rose-200/80 shadow-sm"
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                dir="ltr"
                className="text-xs font-mono font-extrabold text-[#161514]"
              >
                {invoice.invoiceNumber}
              </span>
              {isPaid ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  مسددة {invoice.paidAtLabel ? `• ${invoice.paidAtLabel}` : ""}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                  <Clock className="w-3 h-3" />
                  غير مسددة
                </span>
              )}
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#EFEAE4] text-[#161514]/65 font-semibold">
                {getPlanBadgeLabel(invoice.planSnapshot, invoice.branchesSnapshot)}
              </span>
            </div>

            <p className="text-xs text-[#161514]/65">
              الفترة:{" "}
              <strong dir="ltr" className="font-mono text-[#161514]">
                {invoice.periodStartLabel} → {invoice.periodEndLabel}
              </strong>
            </p>
          </div>

          <div className="text-start sm:text-end shrink-0">
            <span
              dir="ltr"
              className={`text-lg font-extrabold font-mono ${
                isPaid ? "text-emerald-700" : "text-[#DA5004]"
              }`}
            >
              {formatMadAr(invoice.totalAmount)}
            </span>
          </div>
        </div>

        {/* Itemized Mini Breakdown */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#161514]/65 bg-[#EFEAE4]/60 px-3 py-2 rounded-xl">
          <span>
            الاشتراك:{" "}
            <strong className="font-mono text-[#161514]">
              {formatMadAr(invoice.subscriptionFee)}
            </strong>
          </span>
          {invoice.installationFee > 0 && (
            <span>
              التثبيت:{" "}
              <strong className="font-mono text-[#161514]">
                {formatMadAr(invoice.installationFee)}
              </strong>
            </span>
          )}
          <span>
            النقاط ({invoice.pointsUsed}):{" "}
            <strong className="font-mono text-[#161514]">
              {formatMadAr(invoice.pointsFee)}
            </strong>
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {!isPaid ? (
            <button
              type="button"
              disabled={isStatusBusy}
              onClick={() => handleToggleInvoiceStatus(invoice)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              {isStatusBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>تأكيد الدفع</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isStatusBusy}
              onClick={() => handleToggleInvoiceStatus(invoice)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#EFEAE4] border border-[#161514]/15 text-[#161514]/65 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              {isStatusBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
              <span>إرجاع لغير مسددة</span>
            </button>
          )}

          <button
            type="button"
            disabled={isPdfBusy}
            onClick={() => handleDownloadPdf(merchant, invoice)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            {isPdfBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4 text-[#FA7F3B]" />
            )}
            <span>تحميل PDF</span>
          </button>

          <button
            type="button"
            disabled={isWaBusy}
            onClick={() => handleShareWhatsApp(merchant, invoice)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#008069] hover:bg-[#006D59] text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            {isWaBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <MessageSquare className="w-4 h-4" />
            )}
            <span>إرسال واتساب</span>
          </button>

          {!isPaid && (
            <button
              type="button"
              disabled={isInstallBusy}
              onClick={() => handleToggleInstallation(invoice)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-[#EFEAE4] border border-[#161514]/15 text-[#161514]/65 text-xs font-semibold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
            >
              {isInstallBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wrench className="w-3.5 h-3.5" />
              )}
              <span>
                {invoice.installationFee > 0 ? "إلغاء رسوم التثبيت" : "+300 DH تثبيت"}
              </span>
            </button>
          )}
        </div>
      </article>
    );
  };

  const renderUnpaidSection = (merchant: MerchantBillingProfileDto) => (
    <section className="bg-white rounded-3xl border border-[#161514]/10 shadow-sm p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#161514]">
              الفواتير غير المسددة ({merchant.unpaidInvoices.length})
            </h3>
            <p className="text-xs text-[#161514]/65">
              فواتير PDF جاهزة للتحميل أو الإرسال مباشرة للتاجر عبر واتساب
            </p>
          </div>
        </div>
        {merchant.unpaidTotal > 0 && !merchant.isFree && (
          <span
            dir="ltr"
            className="text-sm font-extrabold font-mono text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1 rounded-xl"
          >
            {formatMadAr(merchant.unpaidTotal)}
          </span>
        )}
      </div>

      {merchant.unpaidInvoices.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#EFEAE4]/60 border border-[#161514]/10 text-center space-y-1.5">
          <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
          <p className="text-xs font-bold text-[#161514]">
            لا توجد فواتير غير مسددة حالياً
          </p>
          <p className="text-[11px] text-[#161514]/65">
            {merchant.isFree
              ? "هذا المتجر معفى من الفوترة (مجاني)."
              : `ستصدر الفاتورة القادمة تلقائياً عند اكتمال الدورة يوم ${merchant.activeCycle.periodEndLabel}.`}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {merchant.unpaidInvoices.map((inv) => renderInvoiceCard(merchant, inv))}
        </div>
      )}
    </section>
  );

  const renderPaidSection = (merchant: MerchantBillingProfileDto) => (
    <section className="bg-white rounded-3xl border border-[#161514]/10 shadow-sm p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#161514]">
              الفواتير المسددة ({merchant.paidInvoices.length})
            </h3>
            <p className="text-xs text-[#161514]/65">
              أرشيف المدفوعات المستخلصة مع إمكانية إعادة تحميل PDF في أي وقت
            </p>
          </div>
        </div>
        {merchant.paidTotal > 0 && (
          <span
            dir="ltr"
            className="text-sm font-extrabold font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl"
          >
            {formatMadAr(merchant.paidTotal)}
          </span>
        )}
      </div>

      {merchant.paidInvoices.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#EFEAE4]/60 border border-[#161514]/10 text-center">
          <p className="text-xs text-[#161514]/65">
            لا توجد فواتير مسددة مسجلة لهذا المتجر بعد.
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {paginatedPaidInvoices.map((inv) => renderInvoiceCard(merchant, inv))}
          </div>

          {/* Pagination Controls */}
          {totalPaidPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#161514]/10">
              <button
                type="button"
                disabled={safePaidPage <= 1}
                onClick={() => setPaidPage((p) => Math.max(1, p - 1))}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] disabled:opacity-40 text-xs font-bold text-[#161514] flex items-center gap-1 transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>

              <div className="flex items-center gap-1.5">
                {Array.from({ length: totalPaidPages }, (_, idx) => idx + 1).map(
                  (pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setPaidPage(pageNum)}
                      className={`min-h-[40px] min-w-[40px] rounded-xl text-xs font-mono font-bold transition cursor-pointer ${
                        pageNum === safePaidPage
                          ? "bg-[#F85B04] text-white shadow-sm"
                          : "bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514]"
                      }`}
                    >
                      {pageNum}
                    </button>
                  )
                )}
              </div>

              <button
                type="button"
                disabled={safePaidPage >= totalPaidPages}
                onClick={() => setPaidPage((p) => Math.min(totalPaidPages, p + 1))}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] disabled:opacity-40 text-xs font-bold text-[#161514] flex items-center gap-1 transition cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#161514] tracking-tight flex items-center gap-2.5">
            <Receipt className="w-6 h-6 text-[#F85B04]" />
            <span>الفوترة والاشتراكات الشهرية</span>
          </h1>
          <p className="text-xs text-[#161514]/65 mt-1">
            توليد تلقائي للفواتير عند اكتمال كل شهر اشتراك مع تصدير فواتير PDF رسمية ومشاركتها عبر واتساب.
          </p>
        </div>

        <button
          type="button"
          disabled={isRefreshing}
          onClick={handleRefresh}
          className="min-h-[44px] px-4 py-2 rounded-2xl bg-white hover:bg-[#EFEAE4] border border-[#161514]/15 text-[#161514] text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 text-[#F85B04] ${isRefreshing ? "animate-spin" : ""}`} />
          <span>تحديث الفواتير</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 ${
            feedback.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Compact KPI Strip (2x2 on mobile, 4 cols on lg) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <div className="flex items-center justify-between text-xs text-[#161514]/65">
            <span>غير مسدد</span>
            <Clock className="w-4 h-4 text-rose-600" />
          </div>
          <p dir="ltr" className="text-lg sm:text-xl font-extrabold font-mono text-rose-700 mt-1 text-end">
            {formatMadAr(overview.summary.totalUnpaidAmount)}
          </p>
          <p className="text-[11px] text-[#161514]/65 mt-0.5">
            {overview.summary.unpaidInvoicesCount} فاتورة مستحقة
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <div className="flex items-center justify-between text-xs text-[#161514]/65">
            <span>المحصّل (مسدد)</span>
            <Coins className="w-4 h-4 text-emerald-600" />
          </div>
          <p dir="ltr" className="text-lg sm:text-xl font-extrabold font-mono text-emerald-700 mt-1 text-end">
            {formatMadAr(overview.summary.totalPaidAmount)}
          </p>
          <p className="text-[11px] text-[#161514]/65 mt-0.5">
            {overview.summary.paidInvoicesCount} فاتورة مستخلصة
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <div className="flex items-center justify-between text-xs text-[#161514]/65">
            <span>متاجر عليها فواتير</span>
            <Building2 className="w-4 h-4 text-[#F85B04]" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold font-mono text-[#161514] mt-1">
            {overview.summary.merchantsWithUnpaidCount}
          </p>
          <p className="text-[11px] text-[#161514]/65 mt-0.5">
            من أصل {overview.summary.activeBillableCount} متجر مفوتر
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <div className="flex items-center justify-between text-xs text-[#161514]/65">
            <span>متاجر مجانية</span>
            <Gift className="w-4 h-4 text-violet-600" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold font-mono text-violet-700 mt-1">
            {overview.summary.freeMerchantsCount}
          </p>
          <p className="text-[11px] text-[#161514]/65 mt-0.5">
            معفاة من احتساب الفواتير
          </p>
        </div>
      </div>

      {/* MASTER-DETAIL SPLIT LAYOUT (Desktop lg+) + DRILL-DOWN (Mobile < lg) */}
      <div className="lg:grid lg:grid-cols-12 lg:gap-5 lg:h-[calc(100vh-220px)] lg:min-h-[600px]">
        {/* LEFT/START PANE: Scrollable Merchant List */}
        <aside
          className={`${
            mobileShowDetail ? "hidden lg:flex" : "flex"
          } lg:col-span-4 flex-col min-h-0 bg-white rounded-3xl border border-[#161514]/10 shadow-sm overflow-hidden`}
        >
          {/* Search & Filter Header */}
          <div className="p-4 border-b border-[#161514]/10 space-y-3 shrink-0 bg-white">
            <div className="relative">
              <label htmlFor="billing-merchant-search" className="sr-only">
                ابحث عن متجر بالاسم أو المدينة
              </label>
              <Search className="w-4 h-4 text-[#161514]/50 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
              <input
                id="billing-merchant-search"
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ابحث عن متجر أو مدينة..."
                className="w-full min-h-[44px] ps-10 pe-3 py-2 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:bg-white focus:border-[#F85B04] focus:outline-none text-base text-[#161514]"
              />
            </div>

            <div className="grid grid-cols-5 gap-1">
              {(
                [
                  { id: "ALL" as const, label: "الكل" },
                  { id: "UNPAID" as const, label: "مستحق" },
                  { id: "LOCKED" as const, label: `مقفل (${overview.summary.lockedMerchantsCount})` },
                  { id: "FREE" as const, label: "مجاني" },
                  { id: "CLEAR" as const, label: "خالص" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setListFilter(f.id)}
                  className={`min-h-[38px] px-1.5 py-1.5 rounded-xl text-[10px] font-bold transition truncate cursor-pointer ${
                    listFilter === f.id
                      ? f.id === "LOCKED"
                        ? "bg-rose-600 text-white shadow-sm"
                        : "bg-[#161514] text-white shadow-sm"
                      : "bg-[#EFEAE4] text-[#161514]/65 hover:text-[#161514]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Independently Scrollable Store List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {filteredMerchants.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <Store className="w-8 h-8 text-[#161514]/40 mx-auto" />
                <p className="text-xs font-bold text-[#161514]">
                  لا توجد متاجر مطابقة للبحث
                </p>
              </div>
            ) : (
              filteredMerchants.map((merchant) => {
                const isSelected = selectedMerchant?.merchantId === merchant.merchantId;
                return (
                  <button
                    key={merchant.merchantId}
                    type="button"
                    onClick={() => handleSelectMerchant(merchant.merchantId)}
                    className={`w-full min-h-[68px] p-3.5 rounded-2xl border text-start transition flex items-center justify-between gap-3 cursor-pointer ${
                      isSelected
                        ? "bg-[#F85B04]/10 border-[#F85B04] ring-1 ring-[#F85B04]"
                        : "bg-white hover:bg-[#EFEAE4]/70 border-[#161514]/10"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-[#161514] truncate">
                          {merchant.name}
                        </span>
                        {merchant.isBillingLocked && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 shrink-0">
                            <Lock className="w-2.5 h-2.5" />
                            مقفل
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[#161514]/65 flex-wrap">
                        <span className="truncate max-w-[110px]">{merchant.city}</span>
                        <span>•</span>
                        {merchant.isFree ? (
                          <span className="text-violet-700 font-bold">مجاني</span>
                        ) : (
                          <span className="font-semibold">
                            {merchant.currentPlan}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-end space-y-1">
                      {merchant.isFree ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-violet-100 text-violet-800">
                          0 DH
                        </span>
                      ) : merchant.unpaidCount > 0 ? (
                        <>
                          <span
                            dir="ltr"
                            className="block text-xs font-extrabold font-mono text-rose-700"
                          >
                            {formatMadAr(merchant.unpaidTotal)}
                          </span>
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                            {merchant.unpaidCount} غير مسددة
                          </span>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                          <CheckCircle2 className="w-3 h-3" />
                          خالص
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT/END PANE: Fixed/Independently Scrollable Merchant Billing Details */}
        <section
          className={`${
            mobileShowDetail ? "flex" : "hidden lg:flex"
          } lg:col-span-8 flex-col min-h-0 lg:overflow-y-auto space-y-4 lg:pe-1`}
        >
          {!selectedMerchant ? (
            <div className="bg-white rounded-3xl border border-[#161514]/10 p-10 text-center space-y-2">
              <Receipt className="w-10 h-10 text-[#161514]/40 mx-auto" />
              <p className="text-sm font-bold text-[#161514]">
                اختر متجراً من القائمة لعرض تفاصيل الفوترة
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Sticky Back Bar + Segmented Tabs (< lg only) */}
              <div className="lg:hidden sticky top-16 z-10 -mx-4 px-4 py-3 bg-[#EFEAE4]/95 backdrop-blur-md border-b border-[#161514]/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setMobileShowDetail(false)}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#161514]/15 text-xs font-bold text-[#161514] flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>رجوع للمتاجر</span>
                  </button>
                  <span className="text-sm font-extrabold text-[#161514] truncate">
                    {selectedMerchant.name}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-2xl border border-[#161514]/10">
                  <button
                    type="button"
                    onClick={() => setMobileTab("UNPAID")}
                    className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-bold transition truncate cursor-pointer ${
                      mobileTab === "UNPAID"
                        ? "bg-[#F85B04] text-white shadow-sm"
                        : "text-[#161514]/65"
                    }`}
                  >
                    غير مسددة ({selectedMerchant.unpaidInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileTab("PAID")}
                    className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-bold transition truncate cursor-pointer ${
                      mobileTab === "PAID"
                        ? "bg-[#161514] text-white shadow-sm"
                        : "text-[#161514]/65"
                    }`}
                  >
                    مسددة ({selectedMerchant.paidInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileTab("PLAN")}
                    className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-bold transition truncate cursor-pointer ${
                      mobileTab === "PLAN"
                        ? "bg-[#161514] text-white shadow-sm"
                        : "text-[#161514]/65"
                    }`}
                  >
                    الاشتراك
                  </button>
                </div>
              </div>

              {/* Desktop shows all 3 sections cleanly stacked inside fixed scrollable detail pane;
                  Mobile shows active segmented tab for ultra-clean zero-clutter UX */}
              <div className="hidden lg:block space-y-4">
                {renderPlanSection(selectedMerchant)}
                {renderUnpaidSection(selectedMerchant)}
                {renderPaidSection(selectedMerchant)}
              </div>

              <div className="lg:hidden space-y-4">
                {mobileTab === "PLAN" && renderPlanSection(selectedMerchant)}
                {mobileTab === "UNPAID" && renderUnpaidSection(selectedMerchant)}
                {mobileTab === "PAID" && renderPaidSection(selectedMerchant)}
              </div>
            </>
          )}
        </section>
      </div>
      {/* Quick Confirmation Modal Before Locking a Store */}
      {lockConfirmMerchant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lock-merchant-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="إغلاق"
            onClick={() => setLockConfirmMerchant(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm cursor-default"
          />
          <div className="relative z-10 w-full max-w-md bg-white rounded-3xl border border-rose-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="lock-merchant-modal-title"
                    className="text-base font-bold text-[#161514]"
                  >
                    تأكيد قفل المتجر
                  </h3>
                  <p className="text-xs text-[#161514]/65 truncate">
                    {lockConfirmMerchant.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setLockConfirmMerchant(null)}
                className="min-h-[44px] min-w-[44px] -mt-1 -me-1 rounded-xl flex items-center justify-center text-[#161514]/65 hover:text-[#161514] hover:bg-[#EFEAE4] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 leading-relaxed space-y-1">
              <p className="font-bold">
                سيتم تسجيل خروج المالك وجميع الفروع فوراً ومنع تسجيل الدخول مجدداً.
              </p>
              <p className="text-rose-800">
                ستظهر رسالة &quot;المرجو تسوية وضعيتكم&quot; مع بقاء جميع بيانات المتجر وبطاقات الزبائن محفوظة.
              </p>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                disabled={busyKey === `lock:${lockConfirmMerchant.merchantId}`}
                onClick={() => handleToggleLock(lockConfirmMerchant, true)}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-4 h-4" />
                <span>تأكيد قفل المتجر</span>
              </button>
              <button
                type="button"
                onClick={() => setLockConfirmMerchant(null)}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514] font-semibold text-xs cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
