import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getCachedLatestCampaignForMerchant } from "@/lib/cache";
import { readCustomerSessionFromRequest } from "@/lib/customer-session";
import { getLocalizedRewardName } from "@/lib/i18n/rewards";
import { Locale } from "@/lib/i18n/translations";

function maskPhone(phone: string): string {
  const clean = phone.replace(/\D/g, "");
  if (clean.length < 4) return "••••";
  return `${clean.slice(0, 2)}••••••${clean.slice(-2)}`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: { serial: string } }
) {
  try {
    const { serial } = params;
    const langParam = req.nextUrl.searchParams.get("lang");
    const lang: Locale =
      langParam === "fr" || langParam === "es" ? langParam : "ar";

    const customer = await prisma.customer.findUnique({
      where: { passSerial: serial },
      include: {
        merchant: {
          select: {
            id: true,
            name: true,
            slug: true,
            niche: true,
            city: true,
            phone: true,
            logoIcon: true,
            primaryColor: true,
            bgGradient: true,
            stampsRequired: true,
            rewardName: true,
            customerPrefix: true,
            latitude: true,
            longitude: true,
            radarMessage: true,
            googleMapsUrl: true,
            menuUrl: true,
            instagramUrl: true,
            facebookUrl: true,
            tiktokUrl: true,
            whatsappUrl: true,
            termsText: true,
            autoReview: true,
            autoRadar: true,
            autoWinback: true,
            loyaltyMode: true,
            cashbackType: true,
            cashbackRate: true,
            welcomeCashback: true,
            minCashbackRedeem: true,
            pointsConversionPoints: true,
            pointsConversionAmount: true,
            vipVisitsThreshold: true,
            vipCashbackBonus: true,
            currency: true,
            updatedAt: true,
          },
        },
        transactions: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });

    if (!customer) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Carte de fidélité introuvable"
              : lang === "es"
                ? "Tarjeta de fidelidad no encontrada"
                : "بطاقة الوفاء غير موجودة",
        },
        { status: 404 }
      );
    }

    // Fetch latest campaign (30s LRU cache) & customer notifications in parallel
    const [cachedMerchantCampaign, notifications, session] = await Promise.all([
      getCachedLatestCampaignForMerchant(customer.merchantId),
      prisma.notification.findMany({
        where: {
          merchantId: customer.merchantId,
          OR: [
            { customerId: customer.id },
            { customerId: null, createdAt: { gte: customer.createdAt } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      readCustomerSessionFromRequest(req),
    ]);

    const latestCampaign =
      cachedMerchantCampaign &&
      cachedMerchantCampaign.createdAt >= customer.createdAt
        ? cachedMerchantCampaign
        : null;

    const isAuthorizedOwner = Boolean(session && session.phone === customer.phone);
    const unreadNotifCount = notifications.reduce(
      (acc, n) => acc + (n.isRead ? 0 : 1),
      0
    );

    const etagSeed = [
      customer.passSerial,
      customer.stamps,
      customer.cashbackBalance,
      customer.totalVisits,
      customer.rewardsRedeemed,
      customer.isVip ? 1 : 0,
      customer.isActivated === false ? 0 : 1,
      customer.hasClaimedReviewReward ? 1 : 0,
      customer.updatedAt.getTime(),
      customer.transactions[0]?.id ?? "",
      notifications[0]?.id ?? "",
      unreadNotifCount,
      latestCampaign?.id ?? "",
      customer.merchant.updatedAt.getTime(),
      lang,
      isAuthorizedOwner ? 1 : 0,
    ].join("|");
    const etag = `W/"${createHash("sha1").update(etagSeed).digest("base64url").slice(0, 20)}"`;

    const ifNoneMatch = req.headers.get("if-none-match")?.trim();
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": "no-cache",
        },
      });
    }

    const localizedReward = getLocalizedRewardName(
      customer.merchant.rewardName,
      lang
    );

    const localizedNotifications = notifications.map((n) => {
      if (lang === "ar") return n;

      let title = n.title;
      let body = n.body;

      if (n.type === "STAMP") {
        title =
          lang === "fr"
            ? "Nouveau tampon ajouté ! 🎉"
            : "¡Nuevo sello añadido! 🎉";
        body =
          lang === "fr"
            ? `Merci de votre visite ! Présentez votre carte pour débloquer ${localizedReward}.`
            : `¡Gracias por tu visita! Muestra tu tarjeta para desbloquear ${localizedReward}.`;
      } else if (n.type === "REWARD") {
        title =
          lang === "fr"
            ? "Félicitations pour votre récompense ! 🎁"
            : "¡Felicidades por tu recompensa! 🎁";
        body =
          lang === "fr"
            ? `Votre récompense (${localizedReward}) est prête chez ${customer.merchant.name} !`
            : `¡Tu recompensa (${localizedReward}) está lista en ${customer.merchant.name}!`;
      } else if (n.type === "REVIEW") {
        title =
          lang === "fr"
            ? `Votre avis compte pour ${customer.merchant.name} ⭐`
            : `Tu opinión importa para ${customer.merchant.name} ⭐`;
        body =
          lang === "fr"
            ? "Merci pour votre visite ! Déposez un avis 5 étoiles sur Google Maps."
            : "¡Gracias por tu visita! Deja una reseña de 5 estrellas en Google Maps.";
      } else if (n.type === "WINBACK") {
        title = lang === "fr" ? "Vous nous manquez ! 🎁" : "¡Te extrañamos! 🎁";
        body =
          lang === "fr"
            ? `Passez chez ${customer.merchant.name} cette semaine et profitez d'un tampon cadeau 🎁`
            : `¡Visita ${customer.merchant.name} esta semana y recibe un sello de regalo 🎁!`;
      } else if (n.type === "NEAR_REWARD") {
        title =
          lang === "fr"
            ? "Plus qu'un seul tampon ! ☕"
            : "¡Solo te falta un sello! ☕";
        body =
          lang === "fr"
            ? `Plus qu'un seul tampon pour obtenir ${localizedReward} chez ${customer.merchant.name} !`
            : `¡Solo te falta un sello para conseguir ${localizedReward} en ${customer.merchant.name}!`;
      } else if (n.type === "CASHBACK") {
        const isPointsMode = customer.merchant.cashbackType === "POINTS";
        title =
          lang === "fr"
            ? isPointsMode
              ? "Mise à jour de vos points ! 🪙"
              : "Mise à jour du Cashback ! 💰"
            : isPointsMode
              ? "¡Actualización de tus puntos! 🪙"
              : "¡Actualización de Cashback! 💰";
        body =
          /[\u0600-\u06FF]/.test(n.body)
            ? lang === "fr"
              ? isPointsMode
                ? "Votre solde de points a été mis à jour."
                : "Votre solde de cashback a été mis à jour."
              : isPointsMode
                ? "Tu saldo de puntos ha sido actualizado."
                : "Tu saldo de cashback ha sido actualizado."
            : n.body;
      } else if (n.type === "RADAR") {
        title = customer.merchant.name;
        const customRadar =
          customer.merchant.radarMessage &&
          !/[\u0600-\u06FF]/.test(customer.merchant.radarMessage)
            ? customer.merchant.radarMessage
            : null;
        body =
          lang === "fr"
            ? customRadar || "Vous êtes à proximité ! Passez nous rendre visite."
            : customRadar || "¡Estás cerca! Ven a visitarnos.";
      }

      return {
        ...n,
        title,
        body,
      };
    });

    return NextResponse.json(
      {
        customer: {
          id: customer.id,
          name: customer.name,
          phone: isAuthorizedOwner ? customer.phone : maskPhone(customer.phone),
          memberCode: customer.memberCode,
          passSerial: customer.passSerial,
          loyaltyType: customer.loyaltyType,
          stamps: customer.stamps,
          cashbackBalance: customer.cashbackBalance,
          totalCashbackEarned: customer.totalCashbackEarned,
          totalVisits: customer.totalVisits,
          rewardsRedeemed: customer.rewardsRedeemed,
          isVip: customer.isVip,
          isActivated: customer.isActivated ?? true,
          hasClaimedReviewReward: customer.hasClaimedReviewReward ?? false,
          referredByCode: customer.referredByCode,
          referralsCount: customer.referralsCount,
          lastVisitAt: customer.lastVisitAt,
          walletType: customer.walletType,
          pushSubscription: isAuthorizedOwner
            ? customer.pushSubscription
            : customer.pushSubscription
              ? "configured"
              : null,
        },
        merchant: customer.merchant,
        transactions: customer.transactions,
        latestCampaign,
        notifications: localizedNotifications,
      },
      {
        headers: {
          ETag: etag,
          "Cache-Control": "no-cache",
        },
      }
    );
  } catch (error: unknown) {
    console.error("Error fetching pass data:", error);
    const msg = error instanceof Error ? error.message : "Failed to fetch pass data";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

