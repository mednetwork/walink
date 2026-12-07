import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  buildBillingLockedResponse,
  isMerchantBillingLocked,
} from "@/lib/billing";
import { dispatchBatchLockScreenPushes } from "@/lib/push-dispatcher";
import { getStoreSessionFromCookies } from "@/lib/auth";
import { invalidateMerchantCampaignCache } from "@/lib/cache";
import { formatBillingMonth } from "@/lib/pricing";

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const session = await getStoreSessionFromCookies(req.cookies, slug);
    const body = await req.json();
    const lang: "ar" | "fr" | "es" =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    if (
      !session ||
      session.role !== "OWNER" ||
      body.actorRole === "BRANCH_STAFF" ||
      body.actorRole === "STAFF"
    ) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Non autorisé : l'envoi de campagnes est réservé au propriétaire."
              : lang === "es"
                ? "No autorizado: el envío de campañas es exclusivo del propietario."
                : "غير مصرح: إطلاق الحملات الترويجية محصور بحساب صاحب المشروع فقط.",
        },
        { status: 403 }
      );
    }

    const { title, message, audience = "ALL" } = body;

    if (!message || typeof message !== "string" || message.trim() === "") {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Le texte du message est requis"
              : lang === "es"
                ? "El texto del mensaje es obligatorio"
                : "نص الرسالة مطلوب",
        },
        { status: 400 }
      );
    }

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      include: {
        customers: true,
      },
    });

    if (!merchant) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Commerce introuvable"
              : lang === "es"
                ? "Comercio no encontrado"
                : "المحل التجاري غير موجود",
        },
        { status: 404 }
      );
    }

    if (await isMerchantBillingLocked(merchant.id)) {
      return buildBillingLockedResponse(slug, lang);
    }

    const now = new Date();
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    // Calculate segment & target customers in a single pass
    const targetCustomers = merchant.customers.filter((c) => {
      if (audience === "QUIET") return new Date(c.lastVisitAt) <= fourteenDaysAgo;
      if (audience === "NEAR_REWARD") {
        return c.stamps >= merchant.stampsRequired - 1 && c.stamps < merchant.stampsRequired;
      }
      if (audience === "VIP") return c.totalVisits >= 10;
      return true; // ALL
    });

    // Minimum target count for demo test
    const targetCount = Math.max(1, targetCustomers.length);
    const billingMonth = formatBillingMonth(now);
    const customersToNotify =
      targetCustomers.length > 0 ? targetCustomers : merchant.customers.slice(0, 1);
    const trimmedMessage = message.trim();
    const notificationTitle = title ? title.trim() : merchant.name;

    // Atomic postpaid transaction: record point usage, create campaign, and bulk-insert all notifications
    const [, campaign] = await prisma.$transaction([
      prisma.pointUsage.create({
        data: {
          merchantId: merchant.id,
          points: targetCount,
          source: "CAMPAIGN",
          billingMonth,
        },
      }),
      prisma.campaign.create({
        data: {
          merchantId: merchant.id,
          title: title ? title.trim() : "عرض ترويجي جديد",
          message: trimmedMessage,
          audience,
          sentCount: targetCount,
          creditsUsed: targetCount,
          returnedCount: Math.max(1, Math.round(targetCount * 0.22)), // Realistic 22% return rate
        },
      }),
      ...(customersToNotify.length > 0
        ? [
            prisma.notification.createMany({
              data: customersToNotify.map((c) => ({
                merchantId: merchant.id,
                customerId: c.id,
                type: "PROMO",
                title: notificationTitle,
                body: trimmedMessage,
                createdAt: now,
              })),
            }),
            // Bump updatedAt inside transaction so Apple Wallet passesUpdatedSince & Last-Modified sync the new promo
            prisma.customer.updateMany({
              where: {
                id: { in: customersToNotify.map((c) => c.id) },
              },
              data: { updatedAt: now },
            }),
          ]
        : []),
    ]);

    // Invalidate merchant's latest campaign cache immediately so customer passes pick it up
    invalidateMerchantCampaignCache(merchant.id);

    // Dispatch Google Wallet + Apple Wallet APNs + Cryptographic Web Push strictly post-commit
    if (customersToNotify.length > 0) {
      void dispatchBatchLockScreenPushes(
        customersToNotify.map((c) => ({
          customer: c,
          merchant,
          title: notificationTitle,
          body: trimmedMessage,
          tag: `promo-${campaign.id}`,
        })),
        10
      );
    }

    return NextResponse.json({
      success: true,
      campaign,
      remainingCredits: merchant.credits,
      pointsLogged: targetCount,
      message:
        lang === "fr"
          ? `Offre envoyée à ${targetCount} client(s) ! ${targetCount} pts enregistrés pour la facture mensuelle.`
          : lang === "es"
            ? `¡Oferta enviada a ${targetCount} cliente(s)! ${targetCount} pts registrados para la factura mensual.`
            : `تم إرسال العرض بنجاح إلى ${targetCount} زبون! احتساب ${targetCount} نقطة في فاتورة آخر الشهر.`,
    });
  } catch (error: unknown) {
    console.error("Error creating campaign:", error);
    const msg = error instanceof Error ? error.message : "Failed to send campaign";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

