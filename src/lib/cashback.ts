import { Locale } from "@/lib/i18n/translations";

export const VALID_CASHBACK_TYPES = ["CURRENCY", "POINTS"] as const;
export type CashbackType = (typeof VALID_CASHBACK_TYPES)[number];

export interface MerchantCashbackConfig {
  cashbackType?: string | null;
  cashbackRate?: number | null;
  vipCashbackBonus?: number | null;
  pointsConversionPoints?: number | null;
  pointsConversionAmount?: number | null;
  currency?: string | null;
}

export function normalizeCashbackType(raw?: unknown): CashbackType {
  return raw === "POINTS" ? "POINTS" : "CURRENCY";
}

export function normalizeCashbackRate(
  raw: unknown,
  cashbackType: CashbackType
): number {
  const num = Number(raw);
  if (cashbackType === "POINTS") {
    if (!Number.isFinite(num) || num <= 0) return 2;
    return Number(Math.max(0.5, Math.min(1000, num)).toFixed(2));
  }
  if (!Number.isFinite(num) || num <= 0) return 10;
  return Number(Math.max(1, Math.min(50, num)).toFixed(2));
}

export function normalizePointsConversion(
  pointsRaw?: unknown,
  amountRaw?: unknown
): {
  pointsConversionPoints: number;
  pointsConversionAmount: number;
} {
  const pts = Number(pointsRaw);
  const amt = Number(amountRaw);

  const safePoints =
    Number.isFinite(pts) && pts > 0
      ? Number(Math.max(1, Math.min(100000, pts)).toFixed(2))
      : 100;
  const safeAmount =
    Number.isFinite(amt) && amt > 0
      ? Number(Math.max(0.5, Math.min(100000, amt)).toFixed(2))
      : 10;

  return {
    pointsConversionPoints: safePoints,
    pointsConversionAmount: safeAmount,
  };
}

export function formatCleanNumber(value: number, maxDecimals = 2): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return "0";
  const rounded = Number(num.toFixed(maxDecimals));
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(maxDecimals).replace(/\.?0+$/, "");
}

export function getPointsUnitLabel(locale: Locale | string = "ar"): string {
  if (locale === "fr" || locale === "es") return "pts";
  return "نقطة";
}

export function getEffectiveCashbackRate(
  config: MerchantCashbackConfig,
  isVip: boolean
): number {
  const type = normalizeCashbackType(config.cashbackType);
  const baseRate = normalizeCashbackRate(config.cashbackRate, type);

  if (!isVip) {
    return baseRate;
  }

  const rawVipBonus = config.vipCashbackBonus;
  const vipBonus =
    typeof rawVipBonus === "number" && Number.isFinite(rawVipBonus)
      ? Math.max(0, rawVipBonus)
      : type === "POINTS"
        ? 0
        : 5;

  return Number((baseRate + vipBonus).toFixed(2));
}

export function calculateCashbackEarned(
  billAmount: number,
  config: MerchantCashbackConfig,
  isVip = false
): {
  earned: number;
  effectiveRate: number;
  cashbackType: CashbackType;
} {
  const cashbackType = normalizeCashbackType(config.cashbackType);
  const effectiveRate = getEffectiveCashbackRate(config, isVip);
  const safeBill = Number(billAmount || 0);

  if (!Number.isFinite(safeBill) || safeBill <= 0) {
    return { earned: 0, effectiveRate, cashbackType };
  }

  if (cashbackType === "POINTS") {
    const earned = Number(((safeBill / 10) * effectiveRate).toFixed(2));
    return { earned, effectiveRate, cashbackType };
  }

  const earned = Number(((safeBill * effectiveRate) / 100).toFixed(2));
  return { earned, effectiveRate, cashbackType };
}

export function convertPointsToCurrencyValue(
  points: number,
  pointsConversionPoints?: number | null,
  pointsConversionAmount?: number | null
): number {
  const { pointsConversionPoints: safePts, pointsConversionAmount: safeAmt } =
    normalizePointsConversion(pointsConversionPoints, pointsConversionAmount);
  const numPts = Number(points || 0);
  if (!Number.isFinite(numPts) || numPts <= 0) return 0;
  return Number(((numPts / safePts) * safeAmt).toFixed(2));
}

export function convertCurrencyToPoints(
  currencyValue: number,
  pointsConversionPoints?: number | null,
  pointsConversionAmount?: number | null
): number {
  const { pointsConversionPoints: safePts, pointsConversionAmount: safeAmt } =
    normalizePointsConversion(pointsConversionPoints, pointsConversionAmount);
  const numVal = Number(currencyValue || 0);
  if (!Number.isFinite(numVal) || numVal <= 0) return 0;
  return Number(((numVal / safeAmt) * safePts).toFixed(2));
}

export function formatCashbackBalance(
  value: number,
  cashbackType: string | null | undefined,
  currency = "DH",
  locale: Locale | string = "ar"
): string {
  const type = normalizeCashbackType(cashbackType);
  const num = Number(value || 0);
  if (type === "POINTS") {
    return `${formatCleanNumber(num)} ${getPointsUnitLabel(locale)}`;
  }
  return `${num.toFixed(2)} ${currency}`;
}

export function formatCashbackWithEquivalent(
  value: number,
  config: MerchantCashbackConfig,
  locale: Locale | string = "ar"
): string {
  const type = normalizeCashbackType(config.cashbackType);
  const currency = config.currency || "DH";
  const primary = formatCashbackBalance(value, type, currency, locale);
  if (type !== "POINTS") {
    return primary;
  }
  const equiv = convertPointsToCurrencyValue(
    value,
    config.pointsConversionPoints,
    config.pointsConversionAmount
  );
  return `${primary} (≈ ${equiv.toFixed(2)} ${currency})`;
}

export function formatCashbackRateDisplay(
  rate: number,
  cashbackType: string | null | undefined,
  currency = "DH",
  locale: Locale | string = "ar"
): string {
  const type = normalizeCashbackType(cashbackType);
  const cleanRate = formatCleanNumber(rate);
  if (type === "POINTS") {
    const unit = locale === "ar" ? "نقطة" : "pts";
    return `${cleanRate} ${unit} / 10 ${currency}`;
  }
  return `${cleanRate}%`;
}
