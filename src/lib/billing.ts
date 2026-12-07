import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getStoreSessionCookieName } from "@/lib/auth";
import {
  INSTALLATION_FEE_MAD,
  computeMonthlySubscriptionFee,
  computePointsFee,
  normalizeMerchantPlan,
  type NormalizedMerchantPlan,
} from "@/lib/pricing";
import {
  sendWebPushToSubscription,
  type ValidWebPushSubscription,
} from "@/lib/web-push";
import { runWithBoundedConcurrency } from "@/lib/utils";

export const BILLING_OVERRIDES_SETTING_KEY = "billing:merchant_overrides";
export const BILLING_PUSH_SUBS_SETTING_KEY = "billing:merchant_push_subs";

const MAX_PUSH_SUBS_PER_MERCHANT = 5;

export interface StoredMerchantPushSub {
  subscription: ValidWebPushSubscription;
  locale: "ar" | "fr" | "es";
  updatedAt: string;
}

type MerchantPushSubsMap = Record<string, StoredMerchantPushSub[]>;

function parseMerchantPushSubsMap(raw?: string | null): MerchantPushSubsMap {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as MerchantPushSubsMap;
  } catch {
    return {};
  }
}

export async function upsertMerchantPushSubscription(
  merchantId: string,
  subscription: ValidWebPushSubscription,
  locale: "ar" | "fr" | "es" = "ar"
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
      create: { key: BILLING_PUSH_SUBS_SETTING_KEY, value: "{}" },
      update: {},
    });

    await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${BILLING_PUSH_SUBS_SETTING_KEY} FOR UPDATE`;

    const setting = await tx.systemSetting.findUnique({
      where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
      select: { value: true },
    });

    const map = parseMerchantPushSubsMap(setting?.value);
    const existing = Array.isArray(map[merchantId]) ? map[merchantId] : [];
    const filtered = existing.filter(
      (item) => item?.subscription?.endpoint !== subscription.endpoint
    );
    const nextList: StoredMerchantPushSub[] = [
      {
        subscription,
        locale,
        updatedAt: new Date().toISOString(),
      },
      ...filtered,
    ].slice(0, MAX_PUSH_SUBS_PER_MERCHANT);

    map[merchantId] = nextList;

    await tx.systemSetting.update({
      where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
      data: { value: JSON.stringify(map) },
    });

    return nextList.length;
  });
}

export async function hasMerchantPushSubscription(
  merchantId: string
): Promise<boolean> {
  const setting = await prisma.systemSetting.findUnique({
    where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
    select: { value: true },
  });
  const map = parseMerchantPushSubsMap(setting?.value);
  const subs = map[merchantId];
  return Array.isArray(subs) && subs.length > 0;
}

interface NewlyCreatedInvoicePushInfo {
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  invoiceNumber: string;
  periodStartLabel: string;
  periodEndLabel: string;
  totalAmount: number;
}

async function pruneExpiredMerchantPushEndpoints(
  expiredByMerchant: Map<string, Set<string>>
): Promise<void> {
  if (expiredByMerchant.size === 0) return;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${BILLING_PUSH_SUBS_SETTING_KEY} FOR UPDATE`;
      const setting = await tx.systemSetting.findUnique({
        where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
        select: { value: true },
      });
      if (!setting) return;
      const map = parseMerchantPushSubsMap(setting.value);
      let mutated = false;

      expiredByMerchant.forEach((deadEndpoints, merchantId) => {
        const list = map[merchantId];
        if (!Array.isArray(list)) return;
        const kept = list.filter(
          (item) => !deadEndpoints.has(item?.subscription?.endpoint || "")
        );
        if (kept.length !== list.length) {
          mutated = true;
          if (kept.length === 0) {
            delete map[merchantId];
          } else {
            map[merchantId] = kept;
          }
        }
      });

      if (mutated) {
        await tx.systemSetting.update({
          where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
          data: { value: JSON.stringify(map) },
        });
      }
    });
  } catch (err) {
    console.warn("[BillingPush] Failed to prune expired endpoints:", err);
  }
}

async function dispatchNewInvoicePushNotifications(
  createdInvoices: NewlyCreatedInvoicePushInfo[]
): Promise<void> {
  if (createdInvoices.length === 0) return;

  try {
    const setting = await prisma.systemSetting.findUnique({
      where: { key: BILLING_PUSH_SUBS_SETTING_KEY },
      select: { value: true },
    });
    const map = parseMerchantPushSubsMap(setting?.value);

    const tasks: Array<{
      merchantId: string;
      endpoint: string;
      sub: ValidWebPushSubscription;
      title: string;
      body: string;
      url: string;
      tag: string;
    }> = [];

    for (const inv of createdInvoices) {
      const subs = map[inv.merchantId];
      if (!Array.isArray(subs) || subs.length === 0) continue;

      const amountLabel = `${Number(inv.totalAmount).toFixed(2)} MAD`;
      for (const entry of subs) {
        if (!entry?.subscription?.endpoint) continue;
        const loc = entry.locale || "ar";
        const title =
          loc === "fr"
            ? `Facture Walink prête — ${inv.merchantName}`
            : loc === "es"
              ? `Factura Walink lista — ${inv.merchantName}`
              : `فاتورتك الشهرية جاهزة — ${inv.merchantName}`;
        const body =
          loc === "fr"
            ? `Votre facture N° ${inv.invoiceNumber} (${inv.periodStartLabel} → ${inv.periodEndLabel}) d'un montant de ${amountLabel} est disponible.`
            : loc === "es"
              ? `Tu factura N° ${inv.invoiceNumber} (${inv.periodStartLabel} → ${inv.periodEndLabel}) por ${amountLabel} ya está disponible.`
              : `فاتورة الفترة ${inv.periodStartLabel} → ${inv.periodEndLabel} بقيمة ${amountLabel} جاهزة الآن للعرض والتحميل.`;

        tasks.push({
          merchantId: inv.merchantId,
          endpoint: entry.subscription.endpoint,
          sub: entry.subscription,
          title,
          body,
          url: `/m/${inv.merchantSlug}?tab=billing`,
          tag: `walink-invoice-${inv.invoiceNumber}`,
        });
      }
    }

    if (tasks.length === 0) return;

    const expiredByMerchant = new Map<string, Set<string>>();

    await runWithBoundedConcurrency(tasks, 10, async (task) => {
      const result = await sendWebPushToSubscription(task.sub, {
        title: task.title,
        body: task.body,
        url: task.url,
        tag: task.tag,
      });
      if (result.expired) {
        let bucket = expiredByMerchant.get(task.merchantId);
        if (!bucket) {
          bucket = new Set<string>();
          expiredByMerchant.set(task.merchantId, bucket);
        }
        bucket.add(task.endpoint);
      }
    });

    if (expiredByMerchant.size > 0) {
      await pruneExpiredMerchantPushEndpoints(expiredByMerchant);
    }
  } catch (err) {
    console.warn("[BillingPush] Non-blocking invoice push error:", err);
  }
}

const BILLING_LOCK_CACHE_TTL_MS = 5_000;
let billingLockCache: { lockedIds: Set<string>; expiresAt: number } | null = null;

export function invalidateBillingLockCache(): void {
  billingLockCache = null;
}

export async function getBillingLockedMerchantIds(options?: {
  bypassCache?: boolean;
}): Promise<Set<string>> {
  const now = Date.now();
  if (
    !options?.bypassCache &&
    billingLockCache &&
    billingLockCache.expiresAt > now
  ) {
    return billingLockCache.lockedIds;
  }

  const setting = await prisma.systemSetting.findUnique({
    where: { key: BILLING_OVERRIDES_SETTING_KEY },
    select: { value: true },
  });
  const overrides = parseBillingOverrides(setting?.value);
  const lockedIds = new Set<string>();
  for (const [merchantId, ov] of Object.entries(overrides)) {
    if (ov?.isBillingLocked) {
      lockedIds.add(merchantId);
    }
  }

  billingLockCache = {
    lockedIds,
    expiresAt: now + BILLING_LOCK_CACHE_TTL_MS,
  };
  return lockedIds;
}

export async function isMerchantBillingLocked(
  merchantId: string,
  options?: { bypassCache?: boolean }
): Promise<boolean> {
  if (!merchantId) return false;
  const lockedIds = await getBillingLockedMerchantIds(options);
  return lockedIds.has(merchantId);
}

export function buildBillingLockedResponse(
  slug: string,
  lang: "ar" | "fr" | "es" = "ar"
): NextResponse {
  const message =
    lang === "fr"
      ? "Votre compte magasin est temporairement verrouillé. Veuillez régulariser votre situation."
      : lang === "es"
        ? "La cuenta de su comercio está bloqueada temporalmente. Por favor, regularice su situación."
        : "تم قفل حساب المتجر مؤقتاً. المرجو تسوية وضعيتكم.";

  const response = NextResponse.json(
    {
      error: message,
      code: "BILLING_LOCKED",
    },
    { status: 403 }
  );

  response.cookies.set(getStoreSessionCookieName(slug), "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  return response;
}

export interface CalendarYmd {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface MerchantBillingOverride {
  isFree?: boolean;
  freeSince?: string | null;
  isBillingLocked?: boolean;
  lockedAt?: string | null;
  billingAnchorDate?: string | null; // YYYY-MM-DD
  skipCyclesBefore?: string | null; // YYYY-MM-DD
  nextCyclePlan?: NormalizedMerchantPlan | null;
  nextCycleBranches?: number | null;
  nextCycleEffectiveCycle?: number | null;
}

export type BillingOverridesMap = Record<string, MerchantBillingOverride>;

export interface BillingInvoiceDto {
  id: string;
  merchantId: string;
  monthKey: string; // e.g. "CYCLE-001" or legacy "2026-11"
  invoiceNumber: string;
  cycleNumber: number | null;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD
  periodStartLabel: string; // DD/MM/YYYY
  periodEndLabel: string; // DD/MM/YYYY
  issuedAt: string; // ISO
  issuedAtLabel: string; // DD/MM/YYYY
  planSnapshot: NormalizedMerchantPlan;
  branchesSnapshot: number;
  subscriptionFee: number;
  installationFee: number;
  pointsUsed: number;
  pointsFee: number;
  totalAmount: number;
  status: "PAID" | "UNPAID";
  paidAt: string | null;
  paidAtLabel: string | null;
  noteText: string | null;
  isLegacyMonth: boolean;
}

export interface ActiveBillingCycleDto {
  cycleNumber: number;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD
  periodStartLabel: string; // DD/MM/YYYY
  periodEndLabel: string; // DD/MM/YYYY
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  progressPercent: number;
  pointsUsed: number;
  estimatedPointsFee: number;
  projectedSubscriptionFee: number;
  projectedPlan: NormalizedMerchantPlan;
  projectedBranches: number;
}

export interface MerchantBillingProfileDto {
  merchantId: string;
  slug: string;
  name: string;
  city: string;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  subscribedDateLabel: string; // DD/MM/YYYY
  billingAnchorDate: string; // YYYY-MM-DD
  currentPlan: NormalizedMerchantPlan;
  currentBranches: number;
  currentMonthlyFee: number;
  isFree: boolean;
  freeSince: string | null;
  isBillingLocked: boolean;
  lockedAt: string | null;
  nextCyclePlan: NormalizedMerchantPlan | null;
  nextCycleBranches: number | null;
  nextCycleEffectiveCycle: number | null;
  activeCycle: ActiveBillingCycleDto;
  unpaidInvoices: BillingInvoiceDto[];
  paidInvoices: BillingInvoiceDto[];
  unpaidCount: number;
  unpaidTotal: number;
  paidCount: number;
  paidTotal: number;
}

export interface BillingOverviewSummaryDto {
  totalMerchants: number;
  activeBillableCount: number;
  freeMerchantsCount: number;
  unpaidInvoicesCount: number;
  totalUnpaidAmount: number;
  paidInvoicesCount: number;
  totalPaidAmount: number;
  merchantsWithUnpaidCount: number;
  lockedMerchantsCount: number;
}

export interface BillingOverviewDto {
  generatedAt: string;
  merchants: MerchantBillingProfileDto[];
  summary: BillingOverviewSummaryDto;
}

const CASABLANCA_YMD_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Casablanca",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function toCasablancaYmd(date: Date): CalendarYmd {
  const parts = CASABLANCA_YMD_FORMATTER.formatToParts(date);
  let year = date.getUTCFullYear();
  let month = date.getUTCMonth() + 1;
  let day = date.getUTCDate();

  for (const part of parts) {
    if (part.type === "year") year = Number(part.value) || year;
    if (part.type === "month") month = Number(part.value) || month;
    if (part.type === "day") day = Number(part.value) || day;
  }

  return { year, month, day };
}

export function parseIsoYmd(raw?: string | null): CalendarYmd | null {
  if (!raw || typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatIsoYmd(ymd: CalendarYmd): string {
  return `${ymd.year}-${String(ymd.month).padStart(2, "0")}-${String(ymd.day).padStart(2, "0")}`;
}

export function formatFrDate(ymd: CalendarYmd): string {
  return `${String(ymd.day).padStart(2, "0")}/${String(ymd.month).padStart(2, "0")}/${ymd.year}`;
}

export function formatFrDateFromIso(iso?: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return formatFrDate(toCasablancaYmd(parsed));
}

export function daysInCalendarMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Deterministic calendar month-to-month anniversary calculator.
 * Always computes from the original anchor day (e.g. 31 Jan -> 28/29 Feb -> 31 Mar)
 * so end-of-month anchors never drift permanently.
 */
export function addCalendarMonthsFromAnchor(
  anchor: CalendarYmd,
  monthsOffset: number
): CalendarYmd {
  const totalMonths = anchor.year * 12 + (anchor.month - 1) + monthsOffset;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const maxDay = daysInCalendarMonth(targetYear, targetMonth);
  const targetDay = Math.min(anchor.day, maxDay);
  return { year: targetYear, month: targetMonth, day: targetDay };
}

export function compareYmd(a: CalendarYmd, b: CalendarYmd): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

export function ymdToUtcMidnight(ymd: CalendarYmd): Date {
  return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day, 0, 0, 0, 0));
}

/**
 * Computes the exact UTC instant of 00:00:00 in Africa/Casablanca for a given CalendarYmd.
 * Handles UTC+1 and UTC+0 (Ramadan) transitions accurately without drifting cycle boundaries.
 */
export function ymdToCasablancaMidnight(ymd: CalendarYmd): Date {
  const utcGuessMs = Date.UTC(ymd.year, ymd.month - 1, ymd.day, 0, 0, 0, 0);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Casablanca",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(utcGuessMs));

  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = Number(part.value);
    }
  }
  const casablancaAtGuessMs = Date.UTC(
    map.year || ymd.year,
    (map.month || ymd.month) - 1,
    map.day || ymd.day,
    map.hour || 0,
    map.minute || 0,
    map.second || 0,
    0
  );
  const offsetMs = casablancaAtGuessMs - utcGuessMs;
  return new Date(utcGuessMs - offsetMs);
}

function isPrismaUniqueConflict(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export function diffDaysYmd(start: CalendarYmd, end: CalendarYmd): number {
  const diffMs = ymdToUtcMidnight(end).getTime() - ymdToUtcMidnight(start).getTime();
  return Math.max(0, Math.round(diffMs / 86_400_000));
}

export function parseBillingOverrides(raw?: string | null): BillingOverridesMap {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as BillingOverridesMap;
  } catch {
    return {};
  }
}

interface StoredInvoiceNoteMeta {
  periodStart?: string;
  periodEnd?: string;
  cycleNumber?: number;
  invoiceNumber?: string;
  note?: string | null;
}

function parseInvoiceNoteMeta(raw?: string | null): StoredInvoiceNoteMeta {
  if (!raw || typeof raw !== "string") return {};
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) {
    return { note: trimmed };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { note: trimmed };
    }
    return parsed as StoredInvoiceNoteMeta;
  } catch {
    return { note: trimmed };
  }
}

function buildInvoiceNumber(
  slug: string,
  endYmd: CalendarYmd,
  cycleOrLegacyTag: string
): string {
  const cleanSlug = slug
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4)
    .padEnd(4, "X");
  const ym = `${endYmd.year}${String(endYmd.month).padStart(2, "0")}`;
  return `WLK-${ym}-${cleanSlug}-${cycleOrLegacyTag}`;
}

function formatYearMonth(ymd: CalendarYmd): string {
  return `${ymd.year}-${String(ymd.month).padStart(2, "0")}`;
}

/**
 * Computes the complete Super Admin billing overview using exact calendar monthly
 * anniversary cycles (N+1-free, memory-bounded PointUsage scan, atomic invoice push dedupe).
 */
export async function buildBillingOverview(now: Date = new Date()): Promise<BillingOverviewDto> {
  const todayYmd = toCasablancaYmd(now);

  // 1. Fetch merchants, existing invoices, and overrides first (NO unbounded lifetime PointUsage scan)
  const [merchants, existingInvoices, overridesSetting] = await Promise.all([
    prisma.merchant.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        slug: true,
        name: true,
        city: true,
        phone: true,
        plan: true,
        maxBranches: true,
        isActive: true,
        createdAt: true,
      },
    }),
    prisma.merchantInvoice.findMany({
      orderBy: [{ createdAt: "desc" }],
    }),
    prisma.systemSetting.findUnique({
      where: { key: BILLING_OVERRIDES_SETTING_KEY },
      select: { value: true },
    }),
  ]);

  const overrides = parseBillingOverrides(overridesSetting?.value);

  // Group invoices by merchantId in O(N)
  const invoicesByMerchant = new Map<string, typeof existingInvoices>();
  for (const inv of existingInvoices) {
    const bucket = invoicesByMerchant.get(inv.merchantId);
    if (bucket) {
      bucket.push(inv);
    } else {
      invoicesByMerchant.set(inv.merchantId, [inv]);
    }
  }

  // 2. Plan newly due cycles + active cycle start across all merchants to find earliestNeededCycleStart
  interface PendingDueCycle {
    merchant: (typeof merchants)[number];
    cycleIdx: number;
    cycleKey: string;
    cycleStart: CalendarYmd;
    cycleEnd: CalendarYmd;
    startMs: number;
    endMs: number;
    normalizedPlan: string;
    billableBranches: number;
    subscriptionFee: number;
    installationFee: number;
  }

  const pendingDueCycles: PendingDueCycle[] = [];
  let earliestNeededStartMs = Number.POSITIVE_INFINITY;

  for (const m of merchants) {
    const ov = overrides[m.id] || {};
    const anchorYmd = parseIsoYmd(ov.billingAnchorDate) || toCasablancaYmd(m.createdAt);
    const skipBeforeYmd = parseIsoYmd(ov.skipCyclesBefore);
    const mInvoices = invoicesByMerchant.get(m.id) || [];

    const existingMonthKeys = new Set(mInvoices.map((inv) => inv.month));
    const legacyCoveredYearMonths = new Set(
      mInvoices
        .map((inv) => inv.month)
        .filter((mk) => /^\d{4}-(0[1-9]|1[0-2])$/.test(mk))
    );
    const hasAnyPriorInstallation = mInvoices.some((inv) => inv.installationFee > 0);
    const hasAnyLegacyInvoices = legacyCoveredYearMonths.size > 0;

    let chargedInstallationInBatch = false;

    for (let cycleIdx = 1; cycleIdx <= 120; cycleIdx += 1) {
      const cycleStart = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx - 1);
      const cycleEnd = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx);

      // Active in-progress cycle (cycleEnd > today): track its start for bounded PointUsage query
      if (compareYmd(cycleEnd, todayYmd) > 0) {
        const activeStartMs = ymdToCasablancaMidnight(cycleStart).getTime();
        if (activeStartMs < earliestNeededStartMs) {
          earliestNeededStartMs = activeStartMs;
        }
        break;
      }

      if (ov.isFree) {
        continue;
      }

      if (skipBeforeYmd && compareYmd(cycleEnd, skipBeforeYmd) <= 0) {
        continue;
      }

      const cycleKey = `CYCLE-${String(cycleIdx).padStart(3, "0")}`;
      if (existingMonthKeys.has(cycleKey)) {
        continue;
      }

      // Prevent legacy YYYY-MM double-billing
      if (
        legacyCoveredYearMonths.has(formatYearMonth(cycleStart)) ||
        legacyCoveredYearMonths.has(formatYearMonth(cycleEnd))
      ) {
        continue;
      }

      const useScheduledPlan =
        Boolean(ov.nextCyclePlan) &&
        typeof ov.nextCycleEffectiveCycle === "number" &&
        cycleIdx >= ov.nextCycleEffectiveCycle;

      const rawPlan = useScheduledPlan ? ov.nextCyclePlan : m.plan;
      const rawBranches = useScheduledPlan
        ? Math.max(1, Number(ov.nextCycleBranches) || 1)
        : Math.max(1, m.maxBranches || 1);

      const normalizedPlan = normalizeMerchantPlan(rawPlan, rawBranches);
      const billableBranches =
        normalizedPlan === "MULTI" ? Math.max(2, rawBranches) : 1;
      const subscriptionFee = computeMonthlySubscriptionFee(
        normalizedPlan,
        billableBranches
      );

      const shouldChargeInstallation =
        cycleIdx === 1 &&
        !hasAnyPriorInstallation &&
        !hasAnyLegacyInvoices &&
        !chargedInstallationInBatch;

      const installationFee = shouldChargeInstallation ? INSTALLATION_FEE_MAD : 0;
      if (shouldChargeInstallation) {
        chargedInstallationInBatch = true;
      }

      const startMs = ymdToCasablancaMidnight(cycleStart).getTime();
      const endMs = ymdToCasablancaMidnight(cycleEnd).getTime();
      if (startMs < earliestNeededStartMs) {
        earliestNeededStartMs = startMs;
      }

      pendingDueCycles.push({
        merchant: m,
        cycleIdx,
        cycleKey,
        cycleStart,
        cycleEnd,
        startMs,
        endMs,
        normalizedPlan,
        billableBranches,
        subscriptionFee,
        installationFee,
      });
    }
  }

  // Fetch ONLY PointUsage rows from earliestNeededStartMs onward (bounded by [merchantId, createdAt])
  const boundedPointUsages =
    Number.isFinite(earliestNeededStartMs) && merchants.length > 0
      ? await prisma.pointUsage.findMany({
          where: {
            createdAt: { gte: new Date(earliestNeededStartMs) },
          },
          select: {
            merchantId: true,
            points: true,
            createdAt: true,
          },
        })
      : [];

  const pointsByMerchant = new Map<string, Array<{ points: number; timeMs: number }>>();
  for (const pu of boundedPointUsages) {
    const entry = { points: pu.points, timeMs: pu.createdAt.getTime() };
    const bucket = pointsByMerchant.get(pu.merchantId);
    if (bucket) {
      bucket.push(entry);
    } else {
      pointsByMerchant.set(pu.merchantId, [entry]);
    }
  }

  const sumPointsInRange = (merchantId: string, startMs: number, endMs: number): number => {
    const items = pointsByMerchant.get(merchantId);
    if (!items || items.length === 0) return 0;
    let total = 0;
    for (const item of items) {
      if (item.timeMs >= startMs && item.timeMs < endMs) {
        total += item.points;
      }
    }
    return total;
  };

  // Atomically create newly due invoices one-by-one catching P2002 so concurrent GETs
  // NEVER dispatch duplicate invoice push notifications.
  if (pendingDueCycles.length > 0) {
    const actuallyCreatedPushJobs: NewlyCreatedInvoicePushInfo[] = [];

    for (const due of pendingDueCycles) {
      const pointsUsed = sumPointsInRange(due.merchant.id, due.startMs, due.endMs);
      const pointsFee = computePointsFee(pointsUsed);
      const totalAmount = Number(
        (due.subscriptionFee + due.installationFee + pointsFee).toFixed(2)
      );

      const invoiceNumber = buildInvoiceNumber(
        due.merchant.slug,
        due.cycleEnd,
        String(due.cycleIdx).padStart(3, "0")
      );

      const metaNote: StoredInvoiceNoteMeta = {
        periodStart: formatIsoYmd(due.cycleStart),
        periodEnd: formatIsoYmd(due.cycleEnd),
        cycleNumber: due.cycleIdx,
        invoiceNumber,
      };

      try {
        await prisma.merchantInvoice.create({
          data: {
            merchantId: due.merchant.id,
            month: due.cycleKey,
            planSnapshot: due.normalizedPlan,
            branchesSnapshot: due.billableBranches,
            subscriptionFee: due.subscriptionFee,
            installationFee: due.installationFee,
            pointsUsed,
            pointsFee,
            totalAmount,
            status: "UNPAID",
            paidAt: null,
            notes: JSON.stringify(metaNote),
          },
        });

        actuallyCreatedPushJobs.push({
          merchantId: due.merchant.id,
          merchantSlug: due.merchant.slug,
          merchantName: due.merchant.name,
          invoiceNumber,
          periodStartLabel: formatFrDate(due.cycleStart),
          periodEndLabel: formatFrDate(due.cycleEnd),
          totalAmount,
        });
      } catch (err: unknown) {
        if (!isPrismaUniqueConflict(err)) {
          throw err;
        }
      }
    }

    if (actuallyCreatedPushJobs.length > 0) {
      void dispatchNewInvoicePushNotifications(actuallyCreatedPushJobs).catch(() => {});
    }

    const refreshedInvoices = await prisma.merchantInvoice.findMany({
      orderBy: [{ createdAt: "desc" }],
    });
    invoicesByMerchant.clear();
    for (const inv of refreshedInvoices) {
      const bucket = invoicesByMerchant.get(inv.merchantId);
      if (bucket) {
        bucket.push(inv);
      } else {
        invoicesByMerchant.set(inv.merchantId, [inv]);
      }
    }
  }

  // 3. Build rich DTOs for each merchant + global summary
  const profiles: MerchantBillingProfileDto[] = [];
  let activeBillableCount = 0;
  let freeMerchantsCount = 0;
  let unpaidInvoicesCount = 0;
  let totalUnpaidAmount = 0;
  let paidInvoicesCount = 0;
  let totalPaidAmount = 0;
  let merchantsWithUnpaidCount = 0;
  let lockedMerchantsCount = 0;

  for (const m of merchants) {
    const ov = overrides[m.id] || {};
    const isFree = Boolean(ov.isFree);
    const isBillingLocked = Boolean(ov.isBillingLocked);
    if (isBillingLocked) {
      lockedMerchantsCount += 1;
    }
    const createdYmd = toCasablancaYmd(m.createdAt);
    const anchorYmd = parseIsoYmd(ov.billingAnchorDate) || createdYmd;

    // Determine active in-progress monthly anniversary cycle
    let activeCycleNumber = 1;
    let activeStart = anchorYmd;
    let activeEnd = addCalendarMonthsFromAnchor(anchorYmd, 1);

    for (let cycleIdx = 1; cycleIdx <= 120; cycleIdx += 1) {
      const cStart = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx - 1);
      const cEnd = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx);
      if (compareYmd(cEnd, todayYmd) > 0) {
        activeCycleNumber = cycleIdx;
        activeStart = cStart;
        activeEnd = cEnd;
        break;
      }
    }

    const totalDays = Math.max(1, diffDaysYmd(activeStart, activeEnd));
    const elapsedDays = Math.min(totalDays, diffDaysYmd(activeStart, todayYmd));
    const remainingDays = Math.max(1, totalDays - elapsedDays);
    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round((elapsedDays / totalDays) * 100))
    );

    const safeBranches = Math.max(1, m.maxBranches || 1);
    const currentPlan = normalizeMerchantPlan(m.plan, safeBranches);
    const currentBranches = currentPlan === "MULTI" ? Math.max(2, safeBranches) : 1;
    const currentMonthlyFee = isFree
      ? 0
      : computeMonthlySubscriptionFee(currentPlan, currentBranches);

    const nextCyclePlan = ov.nextCyclePlan
      ? normalizeMerchantPlan(ov.nextCyclePlan, ov.nextCycleBranches || 1)
      : null;
    const nextCycleBranches = nextCyclePlan
      ? nextCyclePlan === "MULTI"
        ? Math.max(2, Number(ov.nextCycleBranches) || 2)
        : 1
      : null;

    const effectiveForActive =
      Boolean(nextCyclePlan) &&
      typeof ov.nextCycleEffectiveCycle === "number" &&
      activeCycleNumber >= ov.nextCycleEffectiveCycle;

    const projectedPlan = effectiveForActive && nextCyclePlan ? nextCyclePlan : currentPlan;
    const projectedBranches =
      effectiveForActive && nextCycleBranches ? nextCycleBranches : currentBranches;

    const activeCyclePointsUsed = sumPointsInRange(
      m.id,
      ymdToCasablancaMidnight(activeStart).getTime(),
      now.getTime() + 1000
    );

    const activeCycle: ActiveBillingCycleDto = {
      cycleNumber: activeCycleNumber,
      periodStart: formatIsoYmd(activeStart),
      periodEnd: formatIsoYmd(activeEnd),
      periodStartLabel: formatFrDate(activeStart),
      periodEndLabel: formatFrDate(activeEnd),
      totalDays,
      elapsedDays,
      remainingDays,
      progressPercent,
      pointsUsed: activeCyclePointsUsed,
      estimatedPointsFee: isFree ? 0 : computePointsFee(activeCyclePointsUsed),
      projectedSubscriptionFee: isFree
        ? 0
        : computeMonthlySubscriptionFee(projectedPlan, projectedBranches),
      projectedPlan,
      projectedBranches,
    };

    const rawInvoices = invoicesByMerchant.get(m.id) || [];
    const mappedInvoices: BillingInvoiceDto[] = rawInvoices.map((inv) => {
      const meta = parseInvoiceNoteMeta(inv.notes);
      const isLegacyMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(inv.month);
      const cycleMatch = inv.month.match(/^CYCLE-(\d+)$/);
      const cycleNum = meta.cycleNumber ?? (cycleMatch ? Number(cycleMatch[1]) : null);

      let periodStartYmd = parseIsoYmd(meta.periodStart);
      let periodEndYmd = parseIsoYmd(meta.periodEnd);

      if (!periodStartYmd || !periodEndYmd) {
        if (cycleNum && cycleNum >= 1) {
          periodStartYmd = addCalendarMonthsFromAnchor(anchorYmd, cycleNum - 1);
          periodEndYmd = addCalendarMonthsFromAnchor(anchorYmd, cycleNum);
        } else if (isLegacyMonth) {
          const [yStr, mStr] = inv.month.split("-");
          const y = Number(yStr);
          const mo = Number(mStr);
          periodStartYmd = { year: y, month: mo, day: 1 };
          periodEndYmd = { year: y, month: mo, day: daysInCalendarMonth(y, mo) };
        } else {
          periodStartYmd = createdYmd;
          periodEndYmd = toCasablancaYmd(inv.createdAt);
        }
      }

      const invoiceNumber =
        meta.invoiceNumber ||
        buildInvoiceNumber(
          m.slug,
          periodEndYmd,
          cycleNum ? String(cycleNum).padStart(3, "0") : inv.month.replace(/[^0-9A-Z]/gi, "")
        );

      const planSnapshot = normalizeMerchantPlan(inv.planSnapshot, inv.branchesSnapshot);
      const issuedYmd = periodEndYmd;

      return {
        id: inv.id,
        merchantId: inv.merchantId,
        monthKey: inv.month,
        invoiceNumber,
        cycleNumber: cycleNum,
        periodStart: formatIsoYmd(periodStartYmd),
        periodEnd: formatIsoYmd(periodEndYmd),
        periodStartLabel: formatFrDate(periodStartYmd),
        periodEndLabel: formatFrDate(periodEndYmd),
        issuedAt: inv.createdAt.toISOString(),
        issuedAtLabel: formatFrDate(issuedYmd),
        planSnapshot,
        branchesSnapshot: Math.max(1, inv.branchesSnapshot || 1),
        subscriptionFee: inv.subscriptionFee,
        installationFee: inv.installationFee,
        pointsUsed: inv.pointsUsed,
        pointsFee: inv.pointsFee,
        totalAmount: inv.totalAmount,
        status: inv.status === "PAID" ? "PAID" : "UNPAID",
        paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
        paidAtLabel: inv.paidAt ? formatFrDate(toCasablancaYmd(inv.paidAt)) : null,
        noteText: meta.note ?? null,
        isLegacyMonth,
      };
    });

    // Sort newest period first
    mappedInvoices.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));

    const unpaidInvoices = mappedInvoices.filter((i) => i.status === "UNPAID");
    const paidInvoices = mappedInvoices.filter((i) => i.status === "PAID");

    const merchantUnpaidTotal = Number(
      unpaidInvoices.reduce((acc, i) => acc + i.totalAmount, 0).toFixed(2)
    );
    const merchantPaidTotal = Number(
      paidInvoices.reduce((acc, i) => acc + i.totalAmount, 0).toFixed(2)
    );

    if (isFree) {
      freeMerchantsCount += 1;
    } else {
      activeBillableCount += 1;
      unpaidInvoicesCount += unpaidInvoices.length;
      totalUnpaidAmount += merchantUnpaidTotal;
      if (unpaidInvoices.length > 0) {
        merchantsWithUnpaidCount += 1;
      }
    }

    paidInvoicesCount += paidInvoices.length;
    totalPaidAmount += merchantPaidTotal;

    profiles.push({
      merchantId: m.id,
      slug: m.slug,
      name: m.name,
      city: m.city,
      phone: m.phone,
      isActive: m.isActive,
      createdAt: m.createdAt.toISOString(),
      subscribedDateLabel: formatFrDate(createdYmd),
      billingAnchorDate: formatIsoYmd(anchorYmd),
      currentPlan,
      currentBranches,
      currentMonthlyFee,
      isFree,
      freeSince: ov.freeSince ?? null,
      isBillingLocked,
      lockedAt: ov.lockedAt ?? null,
      nextCyclePlan,
      nextCycleBranches,
      nextCycleEffectiveCycle: ov.nextCycleEffectiveCycle ?? null,
      activeCycle,
      unpaidInvoices,
      paidInvoices,
      unpaidCount: isFree ? 0 : unpaidInvoices.length,
      unpaidTotal: isFree ? 0 : merchantUnpaidTotal,
      paidCount: paidInvoices.length,
      paidTotal: merchantPaidTotal,
    });
  }

  // Sort merchants: unpaid first (highest due first), then active billable, then free
  profiles.sort((a, b) => {
    if (a.isFree !== b.isFree) return a.isFree ? 1 : -1;
    if (a.unpaidCount !== b.unpaidCount) return b.unpaidCount - a.unpaidCount;
    if (a.unpaidTotal !== b.unpaidTotal) return b.unpaidTotal - a.unpaidTotal;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return {
    generatedAt: now.toISOString(),
    merchants: profiles,
    summary: {
      totalMerchants: profiles.length,
      activeBillableCount,
      freeMerchantsCount,
      unpaidInvoicesCount,
      totalUnpaidAmount: Number(totalUnpaidAmount.toFixed(2)),
      paidInvoicesCount,
      totalPaidAmount: Number(totalPaidAmount.toFixed(2)),
      merchantsWithUnpaidCount,
      lockedMerchantsCount,
    },
  };
}

/**
 * Single-merchant scoped billing profile loader (strictly queries ONLY this merchantId,
 * never scanning other stores) for the Merchant Owner's Billing tab (/api/m/[slug]/billing).
 */
export async function buildMerchantBillingProfile(
  merchantId: string,
  now: Date = new Date()
): Promise<MerchantBillingProfileDto | null> {
  const todayYmd = toCasablancaYmd(now);

  const [merchant, existingInvoices, overridesSetting] = await Promise.all([
    prisma.merchant.findUnique({
      where: { id: merchantId },
      select: {
        id: true,
        slug: true,
        name: true,
        city: true,
        phone: true,
        plan: true,
        maxBranches: true,
        isActive: true,
        createdAt: true,
      },
    }),
    prisma.merchantInvoice.findMany({
      where: { merchantId },
      orderBy: [{ createdAt: "desc" }],
    }),
    prisma.systemSetting.findUnique({
      where: { key: BILLING_OVERRIDES_SETTING_KEY },
      select: { value: true },
    }),
  ]);

  if (!merchant) return null;

  const overrides = parseBillingOverrides(overridesSetting?.value);
  const ov = overrides[merchant.id] || {};
  const isFree = Boolean(ov.isFree);
  const isBillingLocked = Boolean(ov.isBillingLocked);
  const createdYmd = toCasablancaYmd(merchant.createdAt);
  const anchorYmd = parseIsoYmd(ov.billingAnchorDate) || createdYmd;
  const skipBeforeYmd = parseIsoYmd(ov.skipCyclesBefore);

  // Determine active cycle & any unbilled due cycles first so PointUsage query is strictly bounded
  let activeCycleNumber = 1;
  let activeStart = anchorYmd;
  let activeEnd = addCalendarMonthsFromAnchor(anchorYmd, 1);

  interface SinglePendingCycle {
    cycleIdx: number;
    cycleKey: string;
    cycleStart: CalendarYmd;
    cycleEnd: CalendarYmd;
    startMs: number;
    endMs: number;
    normalizedPlan: string;
    billableBranches: number;
    subscriptionFee: number;
    installationFee: number;
  }

  const pendingCycles: SinglePendingCycle[] = [];
  const existingMonthKeys = new Set(existingInvoices.map((inv) => inv.month));
  const legacyCoveredYearMonths = new Set(
    existingInvoices
      .map((inv) => inv.month)
      .filter((mk) => /^\d{4}-(0[1-9]|1[0-2])$/.test(mk))
  );
  const hasAnyPriorInstallation = existingInvoices.some(
    (inv) => inv.installationFee > 0
  );
  const hasAnyLegacyInvoices = legacyCoveredYearMonths.size > 0;
  let chargedInstallationInBatch = false;
  let earliestNeededStartMs = Number.POSITIVE_INFINITY;

  for (let cycleIdx = 1; cycleIdx <= 120; cycleIdx += 1) {
    const cycleStart = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx - 1);
    const cycleEnd = addCalendarMonthsFromAnchor(anchorYmd, cycleIdx);

    if (compareYmd(cycleEnd, todayYmd) > 0) {
      activeCycleNumber = cycleIdx;
      activeStart = cycleStart;
      activeEnd = cycleEnd;
      const activeStartMs = ymdToCasablancaMidnight(cycleStart).getTime();
      if (activeStartMs < earliestNeededStartMs) {
        earliestNeededStartMs = activeStartMs;
      }
      break;
    }

    if (isFree) continue;
    if (skipBeforeYmd && compareYmd(cycleEnd, skipBeforeYmd) <= 0) continue;

    const cycleKey = `CYCLE-${String(cycleIdx).padStart(3, "0")}`;
    if (existingMonthKeys.has(cycleKey)) continue;
    if (
      legacyCoveredYearMonths.has(formatYearMonth(cycleStart)) ||
      legacyCoveredYearMonths.has(formatYearMonth(cycleEnd))
    ) {
      continue;
    }

    const useScheduledPlan =
      Boolean(ov.nextCyclePlan) &&
      typeof ov.nextCycleEffectiveCycle === "number" &&
      cycleIdx >= ov.nextCycleEffectiveCycle;

    const rawPlan = useScheduledPlan ? ov.nextCyclePlan : merchant.plan;
    const rawBranches = useScheduledPlan
      ? Math.max(1, Number(ov.nextCycleBranches) || 1)
      : Math.max(1, merchant.maxBranches || 1);

    const normalizedPlan = normalizeMerchantPlan(rawPlan, rawBranches);
    const billableBranches =
      normalizedPlan === "MULTI" ? Math.max(2, rawBranches) : 1;
    const subscriptionFee = computeMonthlySubscriptionFee(
      normalizedPlan,
      billableBranches
    );

    const shouldChargeInstallation =
      cycleIdx === 1 &&
      !hasAnyPriorInstallation &&
      !hasAnyLegacyInvoices &&
      !chargedInstallationInBatch;

    const installationFee = shouldChargeInstallation ? INSTALLATION_FEE_MAD : 0;
    if (shouldChargeInstallation) {
      chargedInstallationInBatch = true;
    }

    const startMs = ymdToCasablancaMidnight(cycleStart).getTime();
    const endMs = ymdToCasablancaMidnight(cycleEnd).getTime();
    if (startMs < earliestNeededStartMs) {
      earliestNeededStartMs = startMs;
    }

    pendingCycles.push({
      cycleIdx,
      cycleKey,
      cycleStart,
      cycleEnd,
      startMs,
      endMs,
      normalizedPlan,
      billableBranches,
      subscriptionFee,
      installationFee,
    });
  }

  const pointUsages = Number.isFinite(earliestNeededStartMs)
    ? await prisma.pointUsage.findMany({
        where: {
          merchantId,
          createdAt: { gte: new Date(earliestNeededStartMs) },
        },
        select: {
          points: true,
          createdAt: true,
        },
      })
    : [];

  const pointItems = pointUsages.map((p) => ({
    points: p.points,
    timeMs: p.createdAt.getTime(),
  }));

  const sumPointsInRange = (startMs: number, endMs: number): number => {
    let total = 0;
    for (const item of pointItems) {
      if (item.timeMs >= startMs && item.timeMs < endMs) {
        total += item.points;
      }
    }
    return total;
  };

  let rawInvoices = existingInvoices;

  if (!isFree && pendingCycles.length > 0) {
    const actuallyCreatedPushInfos: NewlyCreatedInvoicePushInfo[] = [];

    for (const due of pendingCycles) {
      const pointsUsed = sumPointsInRange(due.startMs, due.endMs);
      const pointsFee = computePointsFee(pointsUsed);
      const totalAmount = Number(
        (due.subscriptionFee + due.installationFee + pointsFee).toFixed(2)
      );

      const invoiceNumber = buildInvoiceNumber(
        merchant.slug,
        due.cycleEnd,
        String(due.cycleIdx).padStart(3, "0")
      );

      const metaNote: StoredInvoiceNoteMeta = {
        periodStart: formatIsoYmd(due.cycleStart),
        periodEnd: formatIsoYmd(due.cycleEnd),
        cycleNumber: due.cycleIdx,
        invoiceNumber,
      };

      try {
        await prisma.merchantInvoice.create({
          data: {
            merchantId: merchant.id,
            month: due.cycleKey,
            planSnapshot: due.normalizedPlan,
            branchesSnapshot: due.billableBranches,
            subscriptionFee: due.subscriptionFee,
            installationFee: due.installationFee,
            pointsUsed,
            pointsFee,
            totalAmount,
            status: "UNPAID",
            paidAt: null,
            notes: JSON.stringify(metaNote),
          },
        });

        actuallyCreatedPushInfos.push({
          merchantId: merchant.id,
          merchantSlug: merchant.slug,
          merchantName: merchant.name,
          invoiceNumber,
          periodStartLabel: formatFrDate(due.cycleStart),
          periodEndLabel: formatFrDate(due.cycleEnd),
          totalAmount,
        });
      } catch (err: unknown) {
        if (!isPrismaUniqueConflict(err)) {
          throw err;
        }
      }
    }

    if (actuallyCreatedPushInfos.length > 0) {
      void dispatchNewInvoicePushNotifications(actuallyCreatedPushInfos).catch(
        () => {}
      );
    }

    rawInvoices = await prisma.merchantInvoice.findMany({
      where: { merchantId },
      orderBy: [{ createdAt: "desc" }],
    });
  }

  const totalDays = Math.max(1, diffDaysYmd(activeStart, activeEnd));
  const elapsedDays = Math.min(totalDays, diffDaysYmd(activeStart, todayYmd));
  const remainingDays = Math.max(1, totalDays - elapsedDays);
  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((elapsedDays / totalDays) * 100))
  );

  const safeBranches = Math.max(1, merchant.maxBranches || 1);
  const currentPlan = normalizeMerchantPlan(merchant.plan, safeBranches);
  const currentBranches = currentPlan === "MULTI" ? Math.max(2, safeBranches) : 1;
  const currentMonthlyFee = isFree
    ? 0
    : computeMonthlySubscriptionFee(currentPlan, currentBranches);

  const nextCyclePlan = ov.nextCyclePlan
    ? normalizeMerchantPlan(ov.nextCyclePlan, ov.nextCycleBranches || 1)
    : null;
  const nextCycleBranches = nextCyclePlan
    ? nextCyclePlan === "MULTI"
      ? Math.max(2, Number(ov.nextCycleBranches) || 2)
      : 1
    : null;

  const effectiveForActive =
    Boolean(nextCyclePlan) &&
    typeof ov.nextCycleEffectiveCycle === "number" &&
    activeCycleNumber >= ov.nextCycleEffectiveCycle;

  const projectedPlan =
    effectiveForActive && nextCyclePlan ? nextCyclePlan : currentPlan;
  const projectedBranches =
    effectiveForActive && nextCycleBranches ? nextCycleBranches : currentBranches;

  const activeCyclePointsUsed = sumPointsInRange(
    ymdToCasablancaMidnight(activeStart).getTime(),
    now.getTime() + 1000
  );

  const activeCycle: ActiveBillingCycleDto = {
    cycleNumber: activeCycleNumber,
    periodStart: formatIsoYmd(activeStart),
    periodEnd: formatIsoYmd(activeEnd),
    periodStartLabel: formatFrDate(activeStart),
    periodEndLabel: formatFrDate(activeEnd),
    totalDays,
    elapsedDays,
    remainingDays,
    progressPercent,
    pointsUsed: activeCyclePointsUsed,
    estimatedPointsFee: isFree ? 0 : computePointsFee(activeCyclePointsUsed),
    projectedSubscriptionFee: isFree
      ? 0
      : computeMonthlySubscriptionFee(projectedPlan, projectedBranches),
    projectedPlan,
    projectedBranches,
  };

  const mappedInvoices: BillingInvoiceDto[] = rawInvoices.map((inv) => {
    const meta = parseInvoiceNoteMeta(inv.notes);
    const isLegacyMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(inv.month);
    const cycleMatch = inv.month.match(/^CYCLE-(\d+)$/);
    const cycleNum =
      meta.cycleNumber ?? (cycleMatch ? Number(cycleMatch[1]) : null);

    let periodStartYmd = parseIsoYmd(meta.periodStart);
    let periodEndYmd = parseIsoYmd(meta.periodEnd);

    if (!periodStartYmd || !periodEndYmd) {
      if (cycleNum && cycleNum >= 1) {
        periodStartYmd = addCalendarMonthsFromAnchor(anchorYmd, cycleNum - 1);
        periodEndYmd = addCalendarMonthsFromAnchor(anchorYmd, cycleNum);
      } else if (isLegacyMonth) {
        const [yStr, mStr] = inv.month.split("-");
        const y = Number(yStr);
        const mo = Number(mStr);
        periodStartYmd = { year: y, month: mo, day: 1 };
        periodEndYmd = { year: y, month: mo, day: daysInCalendarMonth(y, mo) };
      } else {
        periodStartYmd = createdYmd;
        periodEndYmd = toCasablancaYmd(inv.createdAt);
      }
    }

    const invoiceNumber =
      meta.invoiceNumber ||
      buildInvoiceNumber(
        merchant.slug,
        periodEndYmd,
        cycleNum
          ? String(cycleNum).padStart(3, "0")
          : inv.month.replace(/[^0-9A-Z]/gi, "")
      );

    return {
      id: inv.id,
      merchantId: inv.merchantId,
      monthKey: inv.month,
      invoiceNumber,
      cycleNumber: cycleNum,
      periodStart: formatIsoYmd(periodStartYmd),
      periodEnd: formatIsoYmd(periodEndYmd),
      periodStartLabel: formatFrDate(periodStartYmd),
      periodEndLabel: formatFrDate(periodEndYmd),
      issuedAt: inv.createdAt.toISOString(),
      issuedAtLabel: formatFrDate(periodEndYmd),
      planSnapshot: normalizeMerchantPlan(inv.planSnapshot, inv.branchesSnapshot),
      branchesSnapshot: Math.max(1, inv.branchesSnapshot || 1),
      subscriptionFee: inv.subscriptionFee,
      installationFee: inv.installationFee,
      pointsUsed: inv.pointsUsed,
      pointsFee: inv.pointsFee,
      totalAmount: inv.totalAmount,
      status: inv.status === "PAID" ? "PAID" : "UNPAID",
      paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
      paidAtLabel: inv.paidAt ? formatFrDate(toCasablancaYmd(inv.paidAt)) : null,
      noteText: meta.note ?? null,
      isLegacyMonth,
    };
  });

  mappedInvoices.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  const unpaidInvoices = mappedInvoices.filter((i) => i.status === "UNPAID");
  const paidInvoices = mappedInvoices.filter((i) => i.status === "PAID");

  const unpaidTotal = Number(
    unpaidInvoices.reduce((acc, i) => acc + i.totalAmount, 0).toFixed(2)
  );
  const paidTotal = Number(
    paidInvoices.reduce((acc, i) => acc + i.totalAmount, 0).toFixed(2)
  );

  return {
    merchantId: merchant.id,
    slug: merchant.slug,
    name: merchant.name,
    city: merchant.city,
    phone: merchant.phone,
    isActive: merchant.isActive,
    createdAt: merchant.createdAt.toISOString(),
    subscribedDateLabel: formatFrDate(createdYmd),
    billingAnchorDate: formatIsoYmd(anchorYmd),
    currentPlan,
    currentBranches,
    currentMonthlyFee,
    isFree,
    freeSince: ov.freeSince ?? null,
    isBillingLocked,
    lockedAt: ov.lockedAt ?? null,
    nextCyclePlan,
    nextCycleBranches,
    nextCycleEffectiveCycle: ov.nextCycleEffectiveCycle ?? null,
    activeCycle,
    unpaidInvoices,
    paidInvoices,
    unpaidCount: isFree ? 0 : unpaidInvoices.length,
    unpaidTotal: isFree ? 0 : unpaidTotal,
    paidCount: paidInvoices.length,
    paidTotal,
  };
}
