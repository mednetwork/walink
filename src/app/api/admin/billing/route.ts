import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/auth";
import {
  BILLING_OVERRIDES_SETTING_KEY,
  buildBillingOverview,
  formatIsoYmd,
  invalidateBillingLockCache,
  parseBillingOverrides,
  toCasablancaYmd,
  type MerchantBillingOverride,
} from "@/lib/billing";
import {
  INSTALLATION_FEE_MAD,
  normalizeMerchantPlan,
} from "@/lib/pricing";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    if (!(await requireSuperAdmin(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const data = await buildBillingOverview();
    return NextResponse.json(data);
  } catch (error: unknown) {
    console.error("[AdminBilling] GET error:", error);
    const msg = error instanceof Error ? error.message : "تعذر جلب بيانات الفوترة";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

interface BillingPatchPayload {
  action?:
    | "TOGGLE_FREE"
    | "TOGGLE_LOCK"
    | "UPDATE_NEXT_PLAN"
    | "UPDATE_INVOICE_STATUS"
    | "TOGGLE_INSTALLATION";
  merchantId?: string;
  invoiceId?: string;
  isFree?: boolean;
  isBillingLocked?: boolean;
  nextCyclePlan?: string;
  nextCycleBranches?: number;
  effectiveCycle?: number;
  status?: string;
  installationFee?: number;
}

export async function PATCH(req: NextRequest) {
  try {
    if (!(await requireSuperAdmin(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as BillingPatchPayload;
    const action = body.action;

    if (!action) {
      return NextResponse.json(
        { error: "نوع العملية غير محدد" },
        { status: 400 }
      );
    }

    if (action === "TOGGLE_FREE") {
      if (!body.merchantId) {
        return NextResponse.json({ error: "معرف المتجر مطلوب" }, { status: 400 });
      }
      const merchantId = body.merchantId;
      const nextIsFree = Boolean(body.isFree);
      const todayIso = formatIsoYmd(toCasablancaYmd(new Date()));

      const merchantExists = await prisma.merchant.findUnique({
        where: { id: merchantId },
        select: { id: true },
      });
      if (!merchantExists) {
        return NextResponse.json({ error: "المتجر غير موجود" }, { status: 404 });
      }

      await prisma.$transaction(async (tx) => {
        // Ensure SystemSetting row exists before exclusive FOR UPDATE row lock
        await tx.systemSetting.upsert({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          create: { key: BILLING_OVERRIDES_SETTING_KEY, value: "{}" },
          update: {},
        });

        await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${BILLING_OVERRIDES_SETTING_KEY} FOR UPDATE`;

        const setting = await tx.systemSetting.findUnique({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          select: { value: true },
        });

        const overrides = parseBillingOverrides(setting?.value);
        const current: MerchantBillingOverride = overrides[merchantId] || {};

        if (nextIsFree) {
          overrides[merchantId] = {
            ...current,
            isFree: true,
            freeSince: todayIso,
          };
        } else {
          // When exiting Free mode, anchor billing to today so free periods are never retroactively billed
          overrides[merchantId] = {
            ...current,
            isFree: false,
            freeSince: null,
            billingAnchorDate: todayIso,
            skipCyclesBefore: todayIso,
          };
        }

        await tx.systemSetting.update({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          data: { value: JSON.stringify(overrides) },
        });
      });

      const overview = await buildBillingOverview();
      return NextResponse.json({
        success: true,
        message: nextIsFree
          ? "تم تفعيل الوضع المجاني للمتجر بنجاح"
          : "تم إعادة تفعيل الفوترة للمتجر ابتداءً من اليوم",
        ...overview,
      });
    }

    if (action === "TOGGLE_LOCK") {
      if (!body.merchantId) {
        return NextResponse.json({ error: "معرف المتجر مطلوب" }, { status: 400 });
      }
      const merchantId = body.merchantId;
      const nextLocked = Boolean(body.isBillingLocked);

      const merchantExists = await prisma.merchant.findUnique({
        where: { id: merchantId },
        select: { id: true },
      });
      if (!merchantExists) {
        return NextResponse.json({ error: "المتجر غير موجود" }, { status: 404 });
      }

      await prisma.$transaction(async (tx) => {
        await tx.systemSetting.upsert({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          create: { key: BILLING_OVERRIDES_SETTING_KEY, value: "{}" },
          update: {},
        });

        await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${BILLING_OVERRIDES_SETTING_KEY} FOR UPDATE`;

        const setting = await tx.systemSetting.findUnique({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          select: { value: true },
        });

        const overrides = parseBillingOverrides(setting?.value);
        const current: MerchantBillingOverride = overrides[merchantId] || {};

        overrides[merchantId] = {
          ...current,
          isBillingLocked: nextLocked,
          lockedAt: nextLocked ? new Date().toISOString() : null,
        };

        await tx.systemSetting.update({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          data: { value: JSON.stringify(overrides) },
        });
      });

      invalidateBillingLockCache();

      const overview = await buildBillingOverview();
      return NextResponse.json({
        success: true,
        message: nextLocked
          ? "تم قفل المتجر وتسجيل خروج المالك وجميع الفروع فوراً"
          : "تم فتح المتجر بنجاح ويمكن للمالك والفروع تسجيل الدخول الآن",
        ...overview,
      });
    }

    if (action === "UPDATE_NEXT_PLAN") {
      if (!body.merchantId) {
        return NextResponse.json({ error: "معرف المتجر مطلوب" }, { status: 400 });
      }
      const merchantId = body.merchantId;
      const rawBranches = Math.max(1, Math.floor(Number(body.nextCycleBranches) || 1));
      const normalizedPlan = normalizeMerchantPlan(body.nextCyclePlan, rawBranches);
      const effectiveBranches = normalizedPlan === "MULTI" ? Math.max(2, rawBranches) : 1;
      const effectiveCycle = Math.max(1, Math.floor(Number(body.effectiveCycle) || 1));

      const merchantExists = await prisma.merchant.findUnique({
        where: { id: merchantId },
        select: { id: true },
      });
      if (!merchantExists) {
        return NextResponse.json({ error: "المتجر غير موجود" }, { status: 404 });
      }

      await prisma.$transaction(async (tx) => {
        await tx.systemSetting.upsert({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          create: { key: BILLING_OVERRIDES_SETTING_KEY, value: "{}" },
          update: {},
        });

        await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${BILLING_OVERRIDES_SETTING_KEY} FOR UPDATE`;

        const setting = await tx.systemSetting.findUnique({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          select: { value: true },
        });

        const overrides = parseBillingOverrides(setting?.value);
        const current: MerchantBillingOverride = overrides[merchantId] || {};

        overrides[merchantId] = {
          ...current,
          nextCyclePlan: normalizedPlan,
          nextCycleBranches: effectiveBranches,
          nextCycleEffectiveCycle: effectiveCycle,
        };

        await tx.systemSetting.update({
          where: { key: BILLING_OVERRIDES_SETTING_KEY },
          data: { value: JSON.stringify(overrides) },
        });
      });

      const overview = await buildBillingOverview();
      return NextResponse.json({
        success: true,
        message: "تم جدولة تعديل الاشتراك ليُطبّق في الدورة الشهرية القادمة",
        ...overview,
      });
    }

    if (action === "UPDATE_INVOICE_STATUS") {
      if (!body.invoiceId) {
        return NextResponse.json({ error: "معرف الفاتورة مطلوب" }, { status: 400 });
      }
      const invoiceId = body.invoiceId;
      const nextStatus = body.status === "PAID" ? "PAID" : "UNPAID";

      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM \`MerchantInvoice\` WHERE id = ${invoiceId} FOR UPDATE`;

        const existing = await tx.merchantInvoice.findUnique({
          where: { id: invoiceId },
          select: { id: true },
        });
        if (!existing) {
          return null;
        }

        return tx.merchantInvoice.update({
          where: { id: invoiceId },
          data: {
            status: nextStatus,
            paidAt: nextStatus === "PAID" ? new Date() : null,
          },
        });
      });

      if (!updated) {
        return NextResponse.json({ error: "الفاتورة غير موجودة" }, { status: 404 });
      }

      const overview = await buildBillingOverview();
      return NextResponse.json({
        success: true,
        message:
          nextStatus === "PAID"
            ? "تم تأكيد تسديد الفاتورة بنجاح"
            : "تم إرجاع الفاتورة إلى غير مسددة",
        ...overview,
      });
    }

    if (action === "TOGGLE_INSTALLATION") {
      if (!body.invoiceId) {
        return NextResponse.json({ error: "معرف الفاتورة مطلوب" }, { status: 400 });
      }
      const invoiceId = body.invoiceId;

      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM \`MerchantInvoice\` WHERE id = ${invoiceId} FOR UPDATE`;

        const existing = await tx.merchantInvoice.findUnique({
          where: { id: invoiceId },
        });
        if (!existing) {
          return { error: "الفاتورة غير موجودة", status: 404 as const };
        }
        if (existing.status === "PAID") {
          return { error: "لا يمكن تعديل رسوم فاتورة مسددة", status: 400 as const };
        }

        const nextInstallationFee =
          typeof body.installationFee === "number" && !Number.isNaN(body.installationFee)
            ? Math.max(0, Number(body.installationFee))
            : existing.installationFee > 0
            ? 0
            : INSTALLATION_FEE_MAD;

        const nextTotal = Number(
          (existing.subscriptionFee + nextInstallationFee + existing.pointsFee).toFixed(2)
        );

        await tx.merchantInvoice.update({
          where: { id: invoiceId },
          data: {
            installationFee: nextInstallationFee,
            totalAmount: nextTotal,
          },
        });

        return { error: null, status: 200 as const };
      });

      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }

      const overview = await buildBillingOverview();
      return NextResponse.json({
        success: true,
        message: "تم تحديث رسوم التثبيت في الفاتورة",
        ...overview,
      });
    }

    return NextResponse.json({ error: "عملية غير مدعومة" }, { status: 400 });
  } catch (error: unknown) {
    console.error("[AdminBilling] PATCH error:", error);
    const msg = error instanceof Error ? error.message : "تعذر تحديث الفوترة";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
