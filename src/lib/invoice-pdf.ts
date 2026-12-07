import type { jsPDF as JsPdfType } from "jspdf";
import type { BillingInvoiceDto, MerchantBillingProfileDto } from "@/lib/billing";
import { formatWhatsAppDigits, POINT_PRICE_MAD } from "@/lib/pricing";

const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF]/;

function formatMadFr(amount: number): string {
  const fixed = Number(amount || 0).toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${grouped},${decPart} MAD`;
}

function formatPlanLabelFr(plan: string, branches: number): string {
  const upper = (plan || "GROWTH").toUpperCase();
  if (upper === "STARTER") return "Formule Starter";
  if (upper === "MULTI") {
    const count = Math.max(2, branches || 2);
    return `Formule Multi-Branches (${count} succursales)`;
  }
  return "Formule Growth";
}

function loadImageAsPngDataUrl(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 128;
        canvas.height = img.naturalHeight || 128;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Renders an Arabic proper noun (e.g., merchant name or city stored in Arabic)
 * onto a crisp 3x offscreen canvas so jsPDF embeds it as a sharp PNG with zero mojibake.
 */
function renderProperNounCanvas(
  text: string,
  options: { fontSizePt: number; fontWeight?: "400" | "600" | "700"; color?: string }
): { dataUrl: string; widthMm: number; heightMm: number } | null {
  if (typeof document === "undefined") return null;
  const scale = 3;
  const fontPx = Math.round(options.fontSizePt * 1.333);
  const fontSpec = `${options.fontWeight || "700"} ${fontPx}px -apple-system, "SF Arabic", "Alexandria", "Segoe UI", sans-serif`;

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) return null;
  measureCtx.font = fontSpec;
  const metrics = measureCtx.measureText(text);
  const textWidthPx = Math.ceil(metrics.width) + 8;
  const textHeightPx = Math.ceil(fontPx * 1.45);

  const canvas = document.createElement("canvas");
  canvas.width = textWidthPx * scale;
  canvas.height = textHeightPx * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.font = fontSpec;
  ctx.fillStyle = options.color || "#161514";
  ctx.textBaseline = "middle";
  ctx.direction = "rtl";
  ctx.textAlign = "right";
  ctx.fillText(text, textWidthPx - 4, textHeightPx / 2);

  // Convert CSS px to mm (1px ≈ 0.264583mm)
  return {
    dataUrl: canvas.toDataURL("image/png"),
    widthMm: textWidthPx * 0.264583,
    heightMm: textHeightPx * 0.264583,
  };
}

function drawSafeClientText(
  doc: JsPdfType,
  text: string,
  x: number,
  y: number,
  options: { fontSizePt: number; fontWeight?: "400" | "600" | "700"; color?: [number, number, number] }
): void {
  const clean = text.trim();
  if (!clean) return;
  const rgb = options.color || [22, 21, 20];

  if (ARABIC_SCRIPT_REGEX.test(clean)) {
    const hexColor = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const rendered = renderProperNounCanvas(clean, {
      fontSizePt: options.fontSizePt,
      fontWeight: options.fontWeight || "700",
      color: hexColor,
    });
    if (rendered) {
      const clampedWidth = Math.min(rendered.widthMm, 88);
      const ratio = clampedWidth / Math.max(0.1, rendered.widthMm);
      const clampedHeight = rendered.heightMm * ratio;
      doc.addImage(
        rendered.dataUrl,
        "PNG",
        x,
        y - clampedHeight * 0.72,
        clampedWidth,
        clampedHeight
      );
      return;
    }
  }

  doc.setFont("helvetica", options.fontWeight === "400" ? "normal" : "bold");
  doc.setFontSize(options.fontSizePt);
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  doc.text(clean, x, y);
}

export function buildInvoiceFilename(
  merchantSlug: string,
  invoiceNumber: string
): string {
  const safeSlug = merchantSlug.replace(/[^a-zA-Z0-9-_]/g, "");
  const safeInv = invoiceNumber.replace(/[^a-zA-Z0-9-_]/g, "");
  return `Facture-Walink-${safeSlug}-${safeInv}.pdf`;
}

/**
 * Generates an official Moroccan corporate-grade A4 PDF invoice in 100% French.
 */
export async function buildCorporateInvoicePdf(
  merchant: MerchantBillingProfileDto,
  invoice: BillingInvoiceDto
): Promise<{ doc: JsPdfType; filename: string; blob: Blob }> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2;

  // --- 1. Corporate Top Accent Bar (Deep Ink + Walink Coral) ---
  doc.setFillColor(22, 21, 20); // #161514
  doc.rect(0, 0, pageWidth, 6, "F");
  doc.setFillColor(248, 91, 4); // #F85B04
  doc.rect(0, 6, pageWidth, 1.5, "F");

  // --- 2. Header: Brand Identity (Left) + FACTURE Meta (Right) ---
  const logoDataUrl = await loadImageAsPngDataUrl("/logo-mark.png");
  let brandTextX = marginX;

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", marginX, 17, 13, 13);
    brandTextX = marginX + 16.5;
  } else {
    doc.setFillColor(248, 91, 4);
    doc.roundedRect(marginX, 17, 12, 12, 2.5, 2.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(255, 255, 255);
    doc.text("W", marginX + 3.6, 25.3);
    brandTextX = marginX + 15.5;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.setTextColor(22, 21, 20);
  doc.text("Walink", brandTextX, 23.2);
  const walinkWidth = doc.getTextWidth("Walink");
  doc.setTextColor(248, 91, 4);
  doc.text(".ma", brandTextX + walinkWidth, 23.2);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(92, 90, 86);
  doc.text("Solution Digitale de Fidélité Client • Maroc", brandTextX, 28.4);
  doc.text("support@walink.ma  •  https://walink.ma", brandTextX, 33);

  // Right side: FACTURE title + Status Stamp
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(22, 21, 20);
  doc.text("FACTURE", pageWidth - marginX, 24, { align: "right" });

  // Status Stamp Pill
  const isPaid = invoice.status === "PAID";
  const stampText = isPaid ? "PAYÉE" : "IMPAYÉE";
  const stampW = isPaid ? 26 : 29;
  const stampX = pageWidth - marginX - stampW;
  const stampY = 27.5;

  if (isPaid) {
    doc.setFillColor(236, 253, 245); // emerald-50
    doc.setDrawColor(16, 185, 129); // emerald-500
    doc.roundedRect(stampX, stampY, stampW, 7.2, 2, 2, "FD");
    doc.setTextColor(6, 95, 70); // emerald-800
  } else {
    doc.setFillColor(255, 241, 242); // rose-50
    doc.setDrawColor(248, 91, 4); // Walink Coral
    doc.roundedRect(stampX, stampY, stampW, 7.2, 2, 2, "FD");
    doc.setTextColor(190, 18, 60); // rose-700
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text(stampText, stampX + stampW / 2, stampY + 4.9, { align: "center" });

  // Divider line
  doc.setDrawColor(226, 222, 216);
  doc.setLineWidth(0.35);
  doc.line(marginX, 41, pageWidth - marginX, 41);

  // --- 3. Two-Column Info Cards: FACTURÉ À (Left) + DÉTAILS DE FACTURATION (Right) ---
  const blockY = 48;
  const colGap = 8;
  const leftCardW = (contentWidth - colGap) * 0.52;
  const rightCardW = (contentWidth - colGap) * 0.48;
  const rightCardX = marginX + leftCardW + colGap;

  // Left card background
  doc.setFillColor(250, 247, 242); // #FAF7F2 warm editorial cream
  doc.setDrawColor(232, 227, 219);
  doc.roundedRect(marginX, blockY, leftCardW, 38, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(218, 80, 4);
  doc.text("FACTURÉ À", marginX + 5, blockY + 7);

  drawSafeClientText(doc, merchant.name, marginX + 5, blockY + 14.5, {
    fontSizePt: 11.5,
    fontWeight: "700",
    color: [22, 21, 20],
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(82, 80, 76);
  doc.text("Ville :", marginX + 5, blockY + 21.5);
  drawSafeClientText(doc, merchant.city || "Maroc", marginX + 16, blockY + 21.5, {
    fontSizePt: 8.8,
    fontWeight: "400",
    color: [45, 43, 40],
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(82, 80, 76);
  doc.text(`Téléphone : ${merchant.phone || "Non renseigné"}`, marginX + 5, blockY + 27.5);
  doc.text(
    `Formule : ${formatPlanLabelFr(invoice.planSnapshot, invoice.branchesSnapshot)}`,
    marginX + 5,
    blockY + 33.5
  );

  // Right card background
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(232, 227, 219);
  doc.roundedRect(rightCardX, blockY, rightCardW, 38, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(218, 80, 4);
  doc.text("DÉTAILS DE FACTURATION", rightCardX + 5, blockY + 7);

  const metaRows: Array<[string, string]> = [
    ["N° Facture :", invoice.invoiceNumber],
    ["Date d'émission :", invoice.issuedAtLabel],
    ["Période :", `Du ${invoice.periodStartLabel} au ${invoice.periodEndLabel}`],
    ["Référence client :", merchant.slug],
  ];

  let metaY = blockY + 14.5;
  for (const [label, value] of metaRows) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.4);
    doc.setTextColor(102, 100, 96);
    doc.text(label, rightCardX + 5, metaY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(22, 21, 20);
    doc.text(value, rightCardX + rightCardW - 5, metaY, { align: "right" });
    metaY += 6.2;
  }

  // --- 4. Corporate Itemized Table ---
  const tableTop = blockY + 48;
  const colDescX = marginX + 4;
  const colQtyX = marginX + contentWidth * 0.57;
  const colUnitX = marginX + contentWidth * 0.77;
  const colTotalX = pageWidth - marginX - 4;

  // Table Header Bar
  doc.setFillColor(22, 21, 20);
  doc.roundedRect(marginX, tableTop, contentWidth, 9.5, 2, 2, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.3);
  doc.setTextColor(255, 255, 255);
  doc.text("DÉSIGNATION", colDescX, tableTop + 6.2);
  doc.text("QTÉ", colQtyX, tableTop + 6.2, { align: "right" });
  doc.text("PRIX UNIT. (MAD)", colUnitX, tableTop + 6.2, { align: "right" });
  doc.text("TOTAL (MAD)", colTotalX, tableTop + 6.2, { align: "right" });

  // Build line items
  interface LineItem {
    title: string;
    subtitle: string;
    qty: string;
    unitPrice: string;
    total: string;
  }

  const lineItems: LineItem[] = [
    {
      title: `Abonnement mensuel — ${formatPlanLabelFr(invoice.planSnapshot, invoice.branchesSnapshot)}`,
      subtitle: `Période du ${invoice.periodStartLabel} au ${invoice.periodEndLabel}`,
      qty: "1",
      unitPrice: formatMadFr(invoice.subscriptionFee),
      total: formatMadFr(invoice.subscriptionFee),
    },
  ];

  if (invoice.installationFee > 0) {
    lineItems.push({
      title: "Frais de mise en service et configuration initiale",
      subtitle: "Création de la carte digitale, QR stand et paramétrage du compte",
      qty: "1",
      unitPrice: formatMadFr(invoice.installationFee),
      total: formatMadFr(invoice.installationFee),
    });
  }

  if (invoice.pointsUsed > 0) {
    lineItems.push({
      title: "Consommation d'opérations et notifications (0,10 MAD / unité)",
      subtitle: `${invoice.pointsUsed.toLocaleString("fr-FR")} opérations traitées sur la période`,
      qty: invoice.pointsUsed.toLocaleString("fr-FR"),
      unitPrice: formatMadFr(POINT_PRICE_MAD),
      total: formatMadFr(invoice.pointsFee),
    });
  }

  let rowY = tableTop + 9.5;
  lineItems.forEach((item, idx) => {
    const rowH = 14.5;
    if (idx % 2 === 1) {
      doc.setFillColor(250, 247, 242);
      doc.rect(marginX, rowY, contentWidth, rowH, "F");
    }

    doc.setDrawColor(235, 230, 224);
    doc.setLineWidth(0.25);
    doc.line(marginX, rowY + rowH, pageWidth - marginX, rowY + rowH);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(22, 21, 20);
    doc.text(item.title, colDescX, rowY + 6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.6);
    doc.setTextColor(110, 108, 103);
    doc.text(item.subtitle, colDescX, rowY + 10.8);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(45, 43, 40);
    doc.text(item.qty, colQtyX, rowY + 8, { align: "right" });
    doc.text(item.unitPrice, colUnitX, rowY + 8, { align: "right" });

    doc.setFont("helvetica", "bold");
    doc.setTextColor(22, 21, 20);
    doc.text(item.total, colTotalX, rowY + 8, { align: "right" });

    rowY += rowH;
  });

  // --- 5. Totals Summary Box (Right Aligned) ---
  const summaryTop = rowY + 10;
  const summaryW = 82;
  const summaryX = pageWidth - marginX - summaryW;

  doc.setFillColor(250, 247, 242);
  doc.setDrawColor(232, 227, 219);
  doc.roundedRect(summaryX, summaryTop, summaryW, 30, 3, 3, "FD");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(92, 90, 86);
  doc.text("Sous-total :", summaryX + 5, summaryTop + 8);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(22, 21, 20);
  doc.text(formatMadFr(invoice.totalAmount), summaryX + summaryW - 5, summaryTop + 8, {
    align: "right",
  });

  doc.setDrawColor(222, 217, 210);
  doc.line(summaryX + 5, summaryTop + 13, summaryX + summaryW - 5, summaryTop + 13);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(22, 21, 20);
  doc.text(
    isPaid ? "TOTAL RÉGLÉ" : "TOTAL NET À PAYER",
    summaryX + 5,
    summaryTop + 22.5
  );

  doc.setFontSize(12.5);
  doc.setTextColor(isPaid ? 6 : 218, isPaid ? 95 : 80, isPaid ? 70 : 4);
  doc.text(formatMadFr(invoice.totalAmount), summaryX + summaryW - 5, summaryTop + 22.5, {
    align: "right",
  });

  // Payment Status Callout (Left of Totals)
  const statusBoxW = contentWidth - summaryW - 8;
  doc.setFillColor(isPaid ? 236 : 255, isPaid ? 253 : 247, isPaid ? 245 : 237);
  doc.setDrawColor(isPaid ? 167 : 253, isPaid ? 243 : 186, isPaid ? 208 : 116);
  doc.roundedRect(marginX, summaryTop, statusBoxW, 30, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.3);
  doc.setTextColor(isPaid ? 6 : 154, isPaid ? 95 : 52, isPaid ? 70 : 18);
  doc.text(
    isPaid
      ? `Statut : PAYÉE${invoice.paidAtLabel ? ` le ${invoice.paidAtLabel}` : ""}`
      : "Statut : EN ATTENTE DE RÈGLEMENT",
    marginX + 5,
    summaryTop + 9.5
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(82, 80, 76);
  const statusNote = isPaid
    ? "Règlement reçu et validé par l'équipe Walink.ma. Merci pour votre ponctualité."
    : "Merci de procéder au règlement afin d'assurer la continuité de votre programme de fidélité.";
  const wrappedNote = doc.splitTextToSize(statusNote, statusBoxW - 10) as string[];
  doc.text(wrappedNote, marginX + 5, summaryTop + 16);

  // --- 6. Official Corporate Footer ---
  const footerY = pageHeight - 22;
  doc.setDrawColor(226, 222, 216);
  doc.setLineWidth(0.3);
  doc.line(marginX, footerY - 5, pageWidth - marginX, footerY - 5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(22, 21, 20);
  doc.text(
    "Walink.ma — Plateforme de Fidélité Digitale (Apple Wallet, Google Wallet & App Walink)",
    pageWidth / 2,
    footerY,
    { align: "center" }
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(110, 108, 103);
  doc.text(
    "Merci pour votre confiance — support@walink.ma  •  https://walink.ma",
    pageWidth / 2,
    footerY + 5,
    { align: "center" }
  );

  const filename = buildInvoiceFilename(merchant.slug, invoice.invoiceNumber);
  const blob = doc.output("blob");
  return { doc, filename, blob };
}

export async function downloadCorporateInvoicePdf(
  merchant: MerchantBillingProfileDto,
  invoice: BillingInvoiceDto
): Promise<string> {
  const { doc, filename } = await buildCorporateInvoicePdf(merchant, invoice);
  doc.save(filename);
  return filename;
}

export async function shareCorporateInvoiceViaWhatsApp(
  merchant: MerchantBillingProfileDto,
  invoice: BillingInvoiceDto
): Promise<"shared" | "whatsapp_opened"> {
  const { doc, filename, blob } = await buildCorporateInvoicePdf(merchant, invoice);

  const frenchMessage = [
    `Bonjour ${merchant.name},`,
    `Veuillez trouver ci-joint votre facture Walink N° ${invoice.invoiceNumber} pour la période du ${invoice.periodStartLabel} au ${invoice.periodEndLabel}.`,
    `Montant total : ${formatMadFr(invoice.totalAmount)}`,
    invoice.status === "PAID"
      ? `Statut : PAYÉE${invoice.paidAtLabel ? ` le ${invoice.paidAtLabel}` : ""}.`
      : "Statut : En attente de règlement.",
    "Merci pour votre confiance ! — Équipe Walink.ma",
  ].join("\n");

  // Prefer native Web Share API with the real PDF file on mobile (iOS Safari / Android Chrome)
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const pdfFile = new File([blob], filename, { type: "application/pdf" });
      const canShareFiles =
        typeof navigator.canShare === "function"
          ? navigator.canShare({ files: [pdfFile] })
          : false;

      if (canShareFiles) {
        await navigator.share({
          files: [pdfFile],
          title: `Facture Walink ${invoice.invoiceNumber}`,
          text: frenchMessage,
        });
        return "shared";
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        return "shared";
      }
      // Fall through cleanly to download + wa.me
    }
  }

  // Fallback (Desktop & browsers without file sharing): download the PDF + open wa.me
  doc.save(filename);
  const waDigits = formatWhatsAppDigits(merchant.phone);
  const waUrl = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(frenchMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(frenchMessage)}`;

  window.open(waUrl, "_blank", "noopener,noreferrer");
  return "whatsapp_opened";
}
