import { Locale } from "./translations";

/**
 * Intelligent reward name translator for client notifications & push templates.
 * Ensures embedded {rewardName} inside French & Spanish sentences is localized
 * instead of displaying raw Moroccan Darija / Arabic terms like "قهوة فابور".
 */
export function getLocalizedRewardName(
  rewardName: string | null | undefined,
  locale: Locale
): string {
  if (!rewardName || !rewardName.trim()) {
    if (locale === "fr") return "votre récompense";
    if (locale === "es") return "tu recompensa";
    return "مكافأتك";
  }

  const raw = rewardName.trim();

  // If locale is Arabic, sanitize Darija slang "فابور" to standard Arabic "مجانية"
  if (locale === "ar") {
    return raw.replace(/فابور/g, "مجاناً").trim();
  }

  const lower = raw.toLowerCase();

  // 1. Coffee / Café
  if (/قهوة|كافي|coffee|café|espresso|اسبريسو/i.test(lower)) {
    return locale === "fr" ? "un café offert" : "un café gratis";
  }

  // 2. Cappuccino
  if (/كابتشينو|cappuccino/i.test(lower)) {
    return locale === "fr" ? "un cappuccino offert" : "un capuchino gratis";
  }

  // 3. Tea / Thé
  if (/شاي|أتاي|atay|the|thé|tea/i.test(lower)) {
    return locale === "fr" ? "un thé à la menthe offert" : "un té a la menta gratis";
  }

  // 4. Meal / Sandwich / Burger / Tacos / Food
  if (
    /وجبة|سندويتش|ساندويتش|طاكوس|شاورما|بانيني|برجر|بيتزا|طاجين|بلا|food|repas|plat|burger|pizza|sandwich|tacos|panini|shawarma/i.test(
      lower
    )
  ) {
    return locale === "fr" ? "un repas offert" : "una comida gratis";
  }

  // 5. Haircut / Barber / Shave
  if (/حلاقة|تحسينة|لحية|كوب|تصفيف|coiffure|haircut|coupe|barbe|shave/i.test(lower)) {
    return locale === "fr" ? "une coupe offerte" : "un corte gratis";
  }

  // 6. Car Wash / Lavage / Oil Change
  if (/غسيل|لافاج|سيارة|تنظيف|lavage|car wash|vidange|غسل/i.test(lower)) {
    return locale === "fr" ? "un lavage complet offert" : "un lavado completo gratis";
  }

  // 7. Dessert / Pâtisserie / Crêpe / Gâteau
  if (
    /تحلية|حلوى|حلوة|كيك|كريب|وافل|طارت|dessert|gateau|gâteau|patisserie|pâtisserie|crepe|crêpe|waffle/i.test(
      lower
    )
  ) {
    return locale === "fr" ? "un dessert offert" : "un postre gratis";
  }

  // 8. Juice / Smoothie / Milkshake / Drink
  if (/عصير|مشروب|سموذي|ميلك|شيك|jus|juice|smoothie|milkshake|boisson/i.test(lower)) {
    return locale === "fr" ? "une boisson offerte" : "una bebida gratis";
  }

  // 9. Breakfast / Petit Déjeuner / Croissant
  if (/فطور|إفطار|كرواصة|كرواسون|croissant|petit déjeuner|breakfast/i.test(lower)) {
    return locale === "fr" ? "un petit-déjeuner offert" : "un desayuno gratis";
  }

  // 10. Beauty / Spa / Hammam / Manicure
  if (/حمام|مساج|تجميل|مانيكور|بشرة|عناية|spa|hammam|massage|soin|manicure|pedicure/i.test(lower)) {
    return locale === "fr" ? "un soin offert" : "un tratamiento gratis";
  }

  // 11. Discounts: 20%, 50%, etc.
  if (/20%|تخفيض.*20|خصم.*20/i.test(lower)) {
    return locale === "fr" ? "une remise de 20%" : "un descuento del 20%";
  }
  if (/50%|تخفيض.*50|خصم.*50/i.test(lower)) {
    return locale === "fr" ? "une remise de 50%" : "un descuento del 50%";
  }
  if (/%|خصم|تخفيض|reduction|réduction|descuento|remise/i.test(lower)) {
    return locale === "fr" ? "une réduction exclusive" : "un descuento exclusivo";
  }

  // 12. Gift / Cadeau / Offer
  if (/هدية|مكافأة|بونوس|عرض|منتج|cadeau|gift|premio|bono/i.test(lower)) {
    return locale === "fr" ? "un cadeau exclusif" : "un regalo exclusivo";
  }

  // Fallback: Preserve non-Arabic custom reward text cleanly, and never embed Arabic inside fr/es
  if (!/[\u0600-\u06FF]/.test(raw)) {
    return raw;
  }

  return locale === "fr" ? "un cadeau offert" : "un regalo gratis";
}
