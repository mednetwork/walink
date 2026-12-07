import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAdminAccess } from "@/lib/admin-users";
import { checkJoinLookupRateLimit } from "@/lib/daily-stamp-code";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminAccess(req, [
      "outreach:manage",
      "merchants:manage",
      "merchants:view",
    ]);
    if (auth.response) return auth.response;
    const leads = await prisma.lead.findMany({
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ ok: true, leads });
  } catch (error: unknown) {
    console.error("Error fetching leads:", error);
    const msg = error instanceof Error ? error.message : "تعذر جلب الطلبات";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const fwd = req.headers.get("x-forwarded-for");
    const ip = fwd ? fwd.split(",")[0]?.trim() || "unknown" : req.headers.get("x-real-ip")?.trim() || "unknown";
    const rate = checkJoinLookupRateLimit(ip, "leads-submit");
    if (!rate.allowed) {
      return NextResponse.json(
        { ok: false, error: "تم إرسال طلبات كثيرة مؤخراً. يرجى الانتظار قليلاً." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const {
      shopName,
      niche = "cafe",
      city = "الدار البيضاء",
      phone = "",
      plan = "growth",
      price = "199 DH/شهر + 300 DH تثبيت",
      usedDemo = false,
    } = body;

    if (!shopName || typeof shopName !== "string" || shopName.trim() === "") {
      return NextResponse.json(
        { ok: false, error: "اسم المحل التجاري مطلوب" },
        { status: 400 }
      );
    }

    const lead = await prisma.lead.create({
      data: {
        shopName: shopName.trim(),
        niche: String(niche).toLowerCase(),
        city: String(city).trim(),
        phone: phone ? String(phone).trim() : null,
        plan: String(plan).toLowerCase(),
        price: String(price),
        usedDemo: Boolean(usedDemo),
        status: "NEW",
      },
    });

    return NextResponse.json({ ok: true, lead }, { status: 201 });
  } catch (error: unknown) {
    console.error("Error creating lead:", error);
    const msg = error instanceof Error ? error.message : "تعذر تسجيل الطلب";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminAccess(req, [
      "outreach:manage",
      "merchants:manage",
    ]);
    if (auth.response) return auth.response;
    const body = await req.json();
    const { leadId, status, action } = body;

    if (!leadId) {
      return NextResponse.json(
        { ok: false, error: "معرف الطلب مطلوب" },
        { status: 400 }
      );
    }

    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
    });

    if (!lead) {
      return NextResponse.json(
        { ok: false, error: "الطلب غير موجود" },
        { status: 404 }
      );
    }

    // Convert Lead directly to a live Merchant in 1-Click
    if (action === "CONVERT") {
      // Generate clean unique slug
      const baseSlug = lead.shopName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || `shop-${Date.now().toString().slice(-4)}`;

      // Determine niche defaults
      let primaryColor = "#10B981";
      let rewardName = "قهوة فابور";
      let customerPrefix = "السي/للا";

      switch (lead.niche.toLowerCase()) {
        case "barber":
          primaryColor = "#3B82F6";
          rewardName = "حسانة فابور";
          customerPrefix = "السي";
          break;
        case "snack":
          primaryColor = "#F59E0B";
          rewardName = "وجبة فابور";
          customerPrefix = "السي/للا";
          break;
        case "carwash":
          primaryColor = "#06B6D4";
          rewardName = "غسلة فابور";
          customerPrefix = "السي/للا";
          break;
        case "beauty":
          primaryColor = "#EC4899";
          rewardName = "سوان فابور";
          customerPrefix = "للا";
          break;
        case "laundry":
          primaryColor = "#8B5CF6";
          rewardName = "تصبين فابور";
          customerPrefix = "السي/للا";
          break;
        case "other":
          primaryColor = "#10B981";
          rewardName = "كادو فابور";
          customerPrefix = "الزبون المحترم";
          break;
        default:
          primaryColor = "#10B981";
          rewardName = "قهوة فابور";
          customerPrefix = "السي/للا";
          break;
      }

      const planUpper = (lead.plan || "growth").toUpperCase();

      const conversion = await prisma.$transaction(async (tx) => {
        // Atomic check-and-lock: only one concurrent CONVERT succeeds
        const lock = await tx.lead.updateMany({
          where: { id: lead.id, status: { not: "CONVERTED" } },
          data: { status: "CONVERTED" },
        });
        if (lock.count === 0) {
          return null;
        }

        const matchingSlugs = await tx.merchant.findMany({
          where: { slug: { startsWith: baseSlug } },
          select: { slug: true },
        });
        const existingSlugSet = new Set(matchingSlugs.map((m) => m.slug));

        let uniqueSlug = baseSlug;
        let counter = 1;
        while (existingSlugSet.has(uniqueSlug)) {
          uniqueSlug = `${baseSlug}-${counter}`;
          counter++;
        }

        const merchant = await tx.merchant.create({
          data: {
            slug: uniqueSlug,
            name: lead.shopName,
            niche: lead.niche,
            city: lead.city,
            phone: lead.phone || "0600000000",
            primaryColor,
            stampsRequired: 5,
            rewardName,
            customerPrefix,
            credits: 0,
            plan: planUpper === "MULTI" ? "MULTI" : planUpper === "STARTER" ? "STARTER" : "GROWTH",
            maxBranches: planUpper === "MULTI" ? 2 : 1,
            pinCode: "1234",
            staffMembers: "[]",
            isActive: true,
            autoWinback: true,
            autoNearReward: true,
            autoRadar: planUpper !== "STARTER",
            autoReview: planUpper !== "STARTER",
            radarMessage: `راك قريب من ${lead.shopName}! الكارط ديالك واجدة 🎁`,
          },
        });

        const random4Digit = crypto.randomInt(1000, 10000).toString();
        const passSerial = crypto.randomBytes(12).toString("hex");
        await tx.customer.create({
          data: {
            merchantId: merchant.id,
            name: "كريم بناني",
            phone: "0661234567",
            memberCode: random4Digit,
            passSerial,
            stamps: 1,
            totalVisits: 1,
            walletType: "WEBPASS",
            transactions: {
              create: {
                merchantId: merchant.id,
                type: "CARD_CREATED",
                stampsDelta: 1,
                note: "تسجيل أولي + طابع الترحيب هدية",
              },
            },
          },
        });

        const updatedLead = await tx.lead.findUnique({
          where: { id: lead.id },
        });

        return { merchant, updatedLead };
      });

      if (!conversion) {
        return NextResponse.json(
          { ok: false, error: "تم تحويل هذا الطلب مسبقاً" },
          { status: 409 }
        );
      }

      return NextResponse.json({
        ok: true,
        message: `تم تحويل الطلب إلى محل مفعّل بنجاح: ${conversion.merchant.name}`,
        lead: conversion.updatedLead,
        merchant: conversion.merchant,
      });
    }

    // Standard Status Update
    if (status) {
      const updatedLead = await prisma.lead.update({
        where: { id: lead.id },
        data: { status },
      });
      return NextResponse.json({ ok: true, lead: updatedLead });
    }

    return NextResponse.json(
      { ok: false, error: "لا يوجد إجراء محدد للتنفيذ" },
      { status: 400 }
    );
  } catch (error: unknown) {
    console.error("Error updating/converting lead:", error);
    const msg = error instanceof Error ? error.message : "فشل تحديث الطلب";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

