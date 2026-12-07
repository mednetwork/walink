import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getStoreSessionFromCookies } from "@/lib/auth";
import { hasRadarAndReviewsFeature } from "@/lib/pricing";
import { invalidateMerchantCache } from "@/lib/cache";
import { syncMerchantAppleWalletLocations } from "@/lib/apple-wallet";
import { isValidCoordinatePair } from "@/lib/radar";
import {
  normalizeCashbackRate,
  normalizeCashbackType,
  normalizePointsConversion,
} from "@/lib/cashback";
import {
  normalizeSocialUrl,
  normalizeWhatsAppUrl,
  sanitizeHttpUrl,
} from "@/lib/social-links";
import { validateAndSanitizeStaffMembers } from "@/lib/branches";
import {
  buildBillingLockedResponse,
  isMerchantBillingLocked,
} from "@/lib/billing";

export async function PATCH(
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
              ? "Non autorisé : la modification des paramètres est réservée au propriétaire."
              : lang === "es"
                ? "No autorizado: la modificación de ajustes es exclusiva del propietario."
                : "غير مصرح: تعديل إعدادات المتجر ونظام الولاء والفروع محصور بحساب صاحب المشروع فقط.",
        },
        { status: 403 }
      );
    }

    const lockLookup = await prisma.merchant.findUnique({
      where: { slug },
      select: { id: true, pinCode: true },
    });
    if (lockLookup && (await isMerchantBillingLocked(lockLookup.id))) {
      return buildBillingLockedResponse(slug, lang);
    }

    const allowedSettings = [
      "autoWinback",
      "autoReview",
      "autoRadar",
      "autoNearReward",
    ];

    const updateData: Record<string, unknown> = {};

    for (const key of allowedSettings) {
      if (key in body && typeof body[key] === "boolean") {
        updateData[key] = body[key];
      }
    }

    if (body.loyaltyMode && ["STAMPS", "CASHBACK", "BOTH"].includes(body.loyaltyMode)) {
      updateData.loyaltyMode = body.loyaltyMode;
    }

    if (body.cashbackType === "CURRENCY" || body.cashbackType === "POINTS") {
      updateData.cashbackType = body.cashbackType;
    }

    if (body.welcomeCashback !== undefined && !isNaN(Number(body.welcomeCashback))) {
      updateData.welcomeCashback = Math.max(0, Number(body.welcomeCashback));
    }

    if (body.minCashbackRedeem !== undefined && !isNaN(Number(body.minCashbackRedeem))) {
      updateData.minCashbackRedeem = Math.max(0, Number(body.minCashbackRedeem));
    }

    if (body.pointsConversionPoints !== undefined && !isNaN(Number(body.pointsConversionPoints))) {
      updateData.pointsConversionPoints = normalizePointsConversion(
        body.pointsConversionPoints,
        undefined
      ).pointsConversionPoints;
    }

    if (body.pointsConversionAmount !== undefined && !isNaN(Number(body.pointsConversionAmount))) {
      updateData.pointsConversionAmount = normalizePointsConversion(
        undefined,
        body.pointsConversionAmount
      ).pointsConversionAmount;
    }

    if (body.cooldownMinutes !== undefined && !isNaN(Number(body.cooldownMinutes))) {
      updateData.cooldownMinutes = Math.max(0, Math.min(1440, Number(body.cooldownMinutes)));
    }

    if (body.staffMembers !== undefined) {
      const staffCheck = validateAndSanitizeStaffMembers(
        body.staffMembers,
        lockLookup?.pinCode,
        lang
      );
      if (!staffCheck.ok) {
        return NextResponse.json({ error: staffCheck.error }, { status: 400 });
      }
      updateData.staffMembers = staffCheck.serialized;
    }

    if (body.radarZones !== undefined && typeof body.radarZones === "string") {
      updateData.radarZones = body.radarZones;
    }

    const socialFields: Array<{
      key: "menuUrl" | "instagramUrl" | "facebookUrl" | "tiktokUrl";
      platform: "menu" | "instagram" | "facebook" | "tiktok";
      labels: { ar: string; fr: string; es: string };
    }> = [
      {
        key: "menuUrl",
        platform: "menu",
        labels: { ar: "الموقع / المنيو", fr: "Menu / Site web", es: "Menú / Web" },
      },
      {
        key: "instagramUrl",
        platform: "instagram",
        labels: { ar: "إنستغرام", fr: "Instagram", es: "Instagram" },
      },
      {
        key: "facebookUrl",
        platform: "facebook",
        labels: { ar: "فيسبوك", fr: "Facebook", es: "Facebook" },
      },
      {
        key: "tiktokUrl",
        platform: "tiktok",
        labels: { ar: "تيك توك", fr: "TikTok", es: "TikTok" },
      },
    ];

    for (const field of socialFields) {
      if (field.key in body && body[field.key] !== undefined) {
        const res = normalizeSocialUrl(body[field.key], field.platform);
        if (!res.ok) {
          return NextResponse.json(
            {
              error:
                lang === "fr"
                  ? `Lien invalide pour ${field.labels.fr}. Utilisez une URL https:// valide.`
                  : lang === "es"
                    ? `Enlace no válido para ${field.labels.es}. Usa una URL https:// válida.`
                    : `رابط غير صالح في حقل ${field.labels.ar}. يرجى إدخال رابط صحيح يبدأ بـ https://`,
            },
            { status: 400 }
          );
        }
        updateData[field.key] = res.value;
      }
    }

    if ("whatsappUrl" in body && body.whatsappUrl !== undefined) {
      const waRes = normalizeWhatsAppUrl(body.whatsappUrl);
      if (!waRes.ok) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Numéro ou lien WhatsApp invalide."
                : lang === "es"
                  ? "Número o enlace de WhatsApp no válido."
                  : "رقم أو رابط الواتساب غير صالح.",
          },
          { status: 400 }
        );
      }
      updateData.whatsappUrl = waRes.value;
    }

    if (body.termsText !== undefined && typeof body.termsText === "string") {
      updateData.termsText = body.termsText;
    }

    if (body.vipVisitsThreshold !== undefined && !isNaN(Number(body.vipVisitsThreshold))) {
      updateData.vipVisitsThreshold = Math.max(1, Number(body.vipVisitsThreshold));
    }

    if (body.vipCashbackBonus !== undefined && !isNaN(Number(body.vipCashbackBonus))) {
      updateData.vipCashbackBonus = Math.max(0, Number(body.vipCashbackBonus));
    }

    if (body.referralBonus !== undefined && !isNaN(Number(body.referralBonus))) {
      updateData.referralBonus = Math.max(0, Number(body.referralBonus));
    }

    if (body.latitude === null || body.latitude === "") {
      updateData.latitude = null;
    } else if (body.latitude !== undefined) {
      const lat = Number(body.latitude);
      if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Math.abs(lat) > 0.00001) {
        updateData.latitude = lat;
      }
    }

    if (body.longitude === null || body.longitude === "") {
      updateData.longitude = null;
    } else if (body.longitude !== undefined) {
      const lng = Number(body.longitude);
      if (Number.isFinite(lng) && lng >= -180 && lng <= 180 && Math.abs(lng) > 0.00001) {
        updateData.longitude = lng;
      }
    }

    if (body.googleMapsUrl !== undefined) {
      const rawMapsUrl =
        typeof body.googleMapsUrl === "string" ? body.googleMapsUrl.trim() : "";
      if (!rawMapsUrl) {
        updateData.googleMapsUrl = null;
      } else {
        const safeMapsUrl = sanitizeHttpUrl(rawMapsUrl);
        if (!safeMapsUrl) {
          return NextResponse.json(
            {
              error:
                lang === "fr"
                  ? "Lien Google Maps invalide. Utilisez une URL https:// valide."
                  : lang === "es"
                    ? "Enlace de Google Maps no válido. Usa una URL https:// válida."
                    : "رابط Google Maps غير صالح. يرجى إدخال رابط صحيح يبدأ بـ https://",
            },
            { status: 400 }
          );
        }
        updateData.googleMapsUrl = safeMapsUrl;
      }
    }

    if (body.radarMessage !== undefined && typeof body.radarMessage === "string") {
      updateData.radarMessage = body.radarMessage.trim();
    }

    if (body.city !== undefined && typeof body.city === "string") {
      updateData.city = body.city.trim();
    }

    if (body.promoTemplates !== undefined) {
      if (typeof body.promoTemplates === "string") {
        updateData.promoTemplates = body.promoTemplates;
      } else if (Array.isArray(body.promoTemplates)) {
        updateData.promoTemplates = JSON.stringify(body.promoTemplates);
      }
    }

    if (body.branches !== undefined) {
      // Fetch current merchant to validate quota and verify PIN conflicts
      const currentMerchant = await prisma.merchant.findUnique({
        where: { slug },
        select: { id: true, plan: true, maxBranches: true, pinCode: true },
      });

      if (!currentMerchant) {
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

      let branchesArray: Array<{
        id: string;
        name: string;
        city?: string;
        pinCode?: string;
        latitude?: number;
        longitude?: number;
        googleMapsUrl?: string;
        radarMessage?: string;
        phone?: string;
        isMain?: boolean;
      }> = [];

      if (Array.isArray(body.branches)) {
        branchesArray = body.branches;
      } else if (typeof body.branches === "string") {
        try {
          branchesArray = JSON.parse(body.branches);
        } catch {
          branchesArray = [];
        }
      }

      // 1. Strict Quota Enforcement
      const allowedMaxBranches = currentMerchant.maxBranches ?? (currentMerchant.plan === "MULTI" ? 3 : 1);
      if (branchesArray.length > allowedMaxBranches) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? `Limite maximale de succursales atteinte (${allowedMaxBranches}). Contactez l'administrateur pour augmenter votre quota.`
                : lang === "es"
                  ? `Límite máximo de sucursales alcanzado (${allowedMaxBranches}). Contacte al administrador para ampliar su plan.`
                  : `لقد تجاوزت الحد الأقصى للفروع المسموح به في باقتك (${allowedMaxBranches}). يرجى التواصل مع الإدارة لترقية باقتك.`,
            code: "MAX_BRANCHES_EXCEEDED",
            maxBranches: allowedMaxBranches,
          },
          { status: 403 }
        );
      }

      // 2. PIN Validation, URL Sanitization, and Collision Check
      const seenPins = new Set<string>();
      for (const b of branchesArray) {
        if (b.googleMapsUrl !== undefined) {
          const rawBranchUrl =
            typeof b.googleMapsUrl === "string" ? b.googleMapsUrl.trim() : "";
          if (!rawBranchUrl) {
            b.googleMapsUrl = undefined;
          } else {
            const safeBranchUrl = sanitizeHttpUrl(rawBranchUrl);
            if (!safeBranchUrl) {
              return NextResponse.json(
                {
                  error:
                    lang === "fr"
                      ? `Lien Google Maps invalide pour la succursale (${b.name || "sans nom"}). Utilisez une URL https:// valide.`
                      : lang === "es"
                        ? `Enlace de Google Maps no válido para la sucursal (${b.name || "sin nombre"}). Usa una URL https:// válida.`
                        : `رابط Google Maps غير صالح للفرع (${b.name || "بدون اسم"}). يرجى إدخال رابط يبدأ بـ https://`,
                },
                { status: 400 }
              );
            }
            b.googleMapsUrl = safeBranchUrl;
          }
        }
        if (b.pinCode && String(b.pinCode).trim() !== "") {
          const cleanPin = String(b.pinCode).trim();
          if (!/^\d{4}$/.test(cleanPin)) {
            return NextResponse.json(
              {
                error:
                  lang === "fr"
                    ? `Le PIN de la succursale (${b.name || "sans nom"}) doit comporter exactement 4 chiffres.`
                    : lang === "es"
                      ? `El PIN de la sucursal (${b.name || "sin nombre"}) debe tener exactamente 4 dígitos.`
                      : `رمز PIN للفرع (${b.name || "بدون اسم"}) يجب أن يتكون من 4 أرقام حصراً.`,
              },
              { status: 400 }
            );
          }
          if (cleanPin === currentMerchant.pinCode) {
            return NextResponse.json(
              {
                error:
                  lang === "fr"
                    ? `Le PIN de la succursale (${b.name}) ne peut pas être identique au PIN principal du propriétaire.`
                    : lang === "es"
                      ? `El PIN de la sucursal (${b.name}) no puede coincidir con el PIN principal del propietario.`
                      : `رمز PIN للفرع (${b.name}) لا يمكن أن يتطابق مع رمز PIN الرئيسي لصاحب المتجر.`,
              },
              { status: 400 }
            );
          }
          if (seenPins.has(cleanPin)) {
            return NextResponse.json(
              {
                error:
                  lang === "fr"
                    ? `Le code PIN (${cleanPin}) est déjà utilisé par une autre succursale.`
                    : lang === "es"
                      ? `El código PIN (${cleanPin}) está duplicado en otra sucursal.`
                      : `رمز PIN (${cleanPin}) مكرر في أكثر من فرع. يجب أن يكون لكل فرع رمز دخول فريد.`,
              },
              { status: 400 }
            );
          }
          seenPins.add(cleanPin);
          b.pinCode = cleanPin;
        }
      }

      updateData.branches = JSON.stringify(branchesArray);

      // Refinement 4: Sync valid branch coordinates and radarMessage into radarZones (up to 10 locations) without fake defaults
      if (branchesArray.length > 0) {
        const zones = branchesArray
          .filter((b) => isValidCoordinatePair(b.latitude, b.longitude))
          .slice(0, 10)
          .map((b) => ({
            name: b.name || "فرع المحل",
            lat: Number(b.latitude),
            lng: Number(b.longitude),
            message: b.radarMessage || "أنت بالقرب من فرعنا! تفضل بزيارتنا وبطاقتك جاهزة.",
          }));
        updateData.radarZones = JSON.stringify(zones);

        // If there is a main branch or first branch, synchronize primary store metadata & valid GPS
        const mainBranch = branchesArray.find((b) => b.isMain) || branchesArray[0];
        if (mainBranch) {
          if (isValidCoordinatePair(mainBranch.latitude, mainBranch.longitude)) {
            updateData.latitude = Number(mainBranch.latitude);
            updateData.longitude = Number(mainBranch.longitude);
          }
          if (mainBranch.googleMapsUrl) {
            const safeMainUrl = sanitizeHttpUrl(mainBranch.googleMapsUrl);
            if (safeMainUrl) {
              updateData.googleMapsUrl = safeMainUrl;
            }
          }
          if (mainBranch.city) updateData.city = mainBranch.city;
        }
      }
    }

    const existingMerchantState = await prisma.merchant.findUnique({
      where: { slug },
      select: {
        id: true,
        plan: true,
        autoRadar: true,
        latitude: true,
        longitude: true,
        radarMessage: true,
        radarZones: true,
        branches: true,
        cashbackType: true,
        vipCashbackBonus: true,
      },
    });

    if (!existingMerchantState) {
      return NextResponse.json({ error: "المحل التجاري غير موجود" }, { status: 404 });
    }

    const effectiveNextCashbackType =
      typeof updateData.cashbackType === "string"
        ? normalizeCashbackType(updateData.cashbackType)
        : normalizeCashbackType(existingMerchantState.cashbackType);

    if (body.cashbackRate !== undefined && !isNaN(Number(body.cashbackRate))) {
      updateData.cashbackRate = normalizeCashbackRate(
        body.cashbackRate,
        effectiveNextCashbackType
      );
    }

    if (
      normalizeCashbackType(existingMerchantState.cashbackType) !== "POINTS" &&
      effectiveNextCashbackType === "POINTS" &&
      body.vipCashbackBonus === undefined &&
      existingMerchantState.vipCashbackBonus === 5
    ) {
      updateData.vipCashbackBonus = 0;
    }

    if (!hasRadarAndReviewsFeature(existingMerchantState.plan)) {
      updateData.autoRadar = false;
      updateData.autoReview = false;
    }

    const updated = await prisma.merchant.update({
      where: { slug },
      data: updateData,
      select: {
        id: true,
        slug: true,
        plan: true,
        loyaltyMode: true,
        cashbackType: true,
        cashbackRate: true,
        welcomeCashback: true,
        minCashbackRedeem: true,
        pointsConversionPoints: true,
        pointsConversionAmount: true,
        currency: true,
        latitude: true,
        longitude: true,
        googleMapsUrl: true,
        radarMessage: true,
        city: true,
        promoTemplates: true,
        branches: true,
        cooldownMinutes: true,
        staffMembers: true,
        radarZones: true,
        menuUrl: true,
        instagramUrl: true,
        facebookUrl: true,
        tiktokUrl: true,
        whatsappUrl: true,
        termsText: true,
        vipVisitsThreshold: true,
        vipCashbackBonus: true,
        referralBonus: true,
        autoWinback: true,
        autoReview: true,
        autoRadar: true,
        autoNearReward: true,
      },
    });

    invalidateMerchantCache(slug);
    invalidateMerchantCache(updated.slug);

    const radarLocationsChanged =
      updated.plan !== existingMerchantState.plan ||
      updated.autoRadar !== existingMerchantState.autoRadar ||
      updated.latitude !== existingMerchantState.latitude ||
      updated.longitude !== existingMerchantState.longitude ||
      updated.radarMessage !== existingMerchantState.radarMessage ||
      updated.radarZones !== existingMerchantState.radarZones ||
      updated.branches !== existingMerchantState.branches;

    if (radarLocationsChanged) {
      await syncMerchantAppleWalletLocations(updated.id);
    }

    return NextResponse.json({
      success: true,
      message:
        lang === "fr"
          ? "Paramètres enregistrés avec succès"
          : lang === "es"
            ? "Ajustes guardados con éxito"
            : "تم حفظ إعدادات الأتمتة بنجاح",
      settings: updated,
    });
  } catch (error: unknown) {
    console.error("Error updating merchant settings:", error);
    const msg = error instanceof Error ? error.message : "Failed to save settings";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

