import type { StoreSessionPayload } from "@/lib/auth";

export interface StoredBranchItem {
  id: string;
  name: string;
  city: string;
  pinCode?: string;
  latitude?: number;
  longitude?: number;
  googleMapsUrl?: string;
  radarMessage?: string;
  phone?: string;
  isMain?: boolean;
}

export interface StoredStaffMember {
  name: string;
  pin: string;
}

interface BranchSourceMerchant {
  city: string;
  phone?: string | null;
  plan: string;
  maxBranches?: number | null;
  branches?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  googleMapsUrl?: string | null;
  radarMessage?: string | null;
}

/**
 * Parse merchant branches JSON array safely.
 */
export function parseBranchesJson(
  rawBranches?: string | null
): StoredBranchItem[] {
  if (!rawBranches) return [];
  try {
    const parsed: unknown = JSON.parse(rawBranches);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredBranchItem =>
        Boolean(item && typeof item === "object" && "id" in item && "name" in item)
    );
  } catch {
    return [];
  }
}

/**
 * Parse merchant branches JSON and synthesize a default main branch for multi-branch stores when empty.
 */
export function resolveEffectiveBranches(
  merchant: BranchSourceMerchant
): StoredBranchItem[] {
  const isMultiBranch =
    merchant.plan === "MULTI" || (merchant.maxBranches ?? 1) > 1;

  const parsedBranches = parseBranchesJson(merchant.branches);
  if (parsedBranches.length > 0) {
    return parsedBranches;
  }

  if (isMultiBranch) {
    return [
      {
        id: "br_main",
        name: `الفرع الرئيسي (${merchant.city})`,
        city: merchant.city,
        latitude: merchant.latitude ?? undefined,
        longitude: merchant.longitude ?? undefined,
        googleMapsUrl: merchant.googleMapsUrl || "",
        radarMessage:
          merchant.radarMessage ||
          "أنت بالقرب منا! تفضل بزيارتنا وبطاقتك جاهزة.",
        phone: merchant.phone || "",
        isMain: true,
      },
    ];
  }

  return [];
}

export const WEAK_STAFF_PINS = new Set(["1111", "0000", "1234"]);

export type StaffMembersValidationResult =
  | { ok: true; serialized: string; members: StoredStaffMember[] }
  | { ok: false; error: string };

/**
 * Parse legacy staffMembers JSON array safely.
 */
export function parseStaffMembers(
  rawStaffMembers?: string | null
): StoredStaffMember[] {
  if (!rawStaffMembers) return [];
  try {
    const parsed: unknown = JSON.parse(rawStaffMembers);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredStaffMember =>
        Boolean(
          item &&
            typeof item === "object" &&
            "pin" in item &&
            typeof (item as StoredStaffMember).pin === "string"
        )
    );
  } catch {
    return [];
  }
}

/**
 * Validates and sanitizes merchant staffMembers payload on save.
 * Rejects weak/default PINs ("1111", "0000", "1234"), non-4-digit PINs,
 * duplicate PINs, and collisions with the merchant owner PIN.
 */
export function validateAndSanitizeStaffMembers(
  rawStaffMembers: unknown,
  ownerPin?: string | null,
  lang: "ar" | "fr" | "es" = "ar"
): StaffMembersValidationResult {
  let list: unknown[] = [];
  if (Array.isArray(rawStaffMembers)) {
    list = rawStaffMembers;
  } else if (typeof rawStaffMembers === "string") {
    const trimmed = rawStaffMembers.trim();
    if (!trimmed) {
      return { ok: true, serialized: "[]", members: [] };
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        return {
          ok: false,
          error:
            lang === "fr"
              ? "Format de la liste des employés invalide."
              : lang === "es"
                ? "Formato de lista de empleados no válido."
                : "صيغة قائمة الموظفين غير صالحة.",
        };
      }
      list = parsed;
    } catch {
      return {
        ok: false,
        error:
          lang === "fr"
            ? "Format JSON des employés invalide."
            : lang === "es"
              ? "Formato JSON de empleados no válido."
              : "تعذر قراءة قائمة الموظفين.",
      };
    }
  } else {
    return { ok: true, serialized: "[]", members: [] };
  }

  const sanitized: StoredStaffMember[] = [];
  const seenPins = new Set<string>();
  const cleanOwnerPin = typeof ownerPin === "string" ? ownerPin.trim() : "";

  for (const item of list.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const cleanName =
      typeof record.name === "string" ? record.name.trim().slice(0, 80) : "";
    const cleanPin = typeof record.pin === "string" ? record.pin.trim() : "";

    if (!/^\d{4}$/.test(cleanPin)) {
      return {
        ok: false,
        error:
          lang === "fr"
            ? `Le code PIN de l'employé (${cleanName || "sans nom"}) doit contenir exactement 4 chiffres.`
            : lang === "es"
              ? `El PIN del empleado (${cleanName || "sin nombre"}) debe tener exactamente 4 dígitos.`
              : `رمز PIN للموظف (${cleanName || "بدون اسم"}) يجب أن يتكون من 4 أرقام حصراً.`,
      };
    }

    if (WEAK_STAFF_PINS.has(cleanPin)) {
      return {
        ok: false,
        error:
          lang === "fr"
            ? `Le code PIN (${cleanPin}) est trop faible. Choisissez un PIN unique différent de 1111, 0000 ou 1234.`
            : lang === "es"
              ? `El PIN (${cleanPin}) es demasiado débil. Elige un PIN único distinto de 1111, 0000 o 1234.`
              : `رمز PIN (${cleanPin}) ضعيف وغير مسموح به أمنياً. يرجى اختيار رمز مختلف عن 1111 و 0000 و 1234.`,
      };
    }

    if (cleanOwnerPin && cleanPin === cleanOwnerPin) {
      return {
        ok: false,
        error:
          lang === "fr"
            ? `Le code PIN de l'employé (${cleanName || "sans nom"}) ne peut pas être identique au PIN du propriétaire.`
            : lang === "es"
              ? `El PIN del empleado (${cleanName || "sin nombre"}) no puede coincidir con el PIN del propietario.`
              : `رمز PIN للموظف (${cleanName || "بدون اسم"}) لا يمكن أن يتطابق مع رمز صاحب المتجر.`,
      };
    }

    if (seenPins.has(cleanPin)) {
      return {
        ok: false,
        error:
          lang === "fr"
            ? `Le code PIN (${cleanPin}) est déjà attribué à un autre employé.`
            : lang === "es"
              ? `El PIN (${cleanPin}) ya está asignado a otro empleado.`
              : `رمز PIN (${cleanPin}) مكرر لدى أكثر من موظف.`,
      };
    }

    seenPins.add(cleanPin);
    sanitized.push({
      name: cleanName || "كاشير",
      pin: cleanPin,
    });
  }

  return {
    ok: true,
    serialized: JSON.stringify(sanitized),
    members: sanitized,
  };
}

/**
 * Filter and sanitize branch data according to the authenticated store session role.
 */
export function filterBranchesForSession(
  branches: StoredBranchItem[],
  session: StoreSessionPayload | null
): {
  branches: StoredBranchItem[];
  matchedBranch: StoredBranchItem | null;
} {
  if (!session) {
    return { branches: [], matchedBranch: null };
  }

  if (session.role === "OWNER") {
    return { branches, matchedBranch: null };
  }

  if (session.role === "BRANCH_STAFF") {
    const matchedBranch =
      branches.find(
        (b) =>
          (session.branchId && b.id === session.branchId) ||
          (session.branchName && b.name === session.branchName)
      ) || null;
    return {
      branches: matchedBranch ? [matchedBranch] : [],
      matchedBranch,
    };
  }

  return { branches: [], matchedBranch: null };
}
