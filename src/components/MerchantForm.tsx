"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import QRCode from "qrcode";
import { getJoinUrl } from "@/lib/urls";
import { sanitizeHttpUrl } from "@/lib/social-links";
import {
  calculateCashbackEarned,
  convertPointsToCurrencyValue,
  formatCleanNumber,
} from "@/lib/cashback";
import {
  Store,
  MapPin,
  Phone,
  KeyRound,
  Award,
  Coins,
  Radio,
  Sparkles,
  ChevronRight,
  Save,
  Check,
  CheckCircle2,
  AlertCircle,
  Eye,
  QrCode,
  Search,
  Link2,
  Download,
  Copy,
  LocateFixed,
  Loader2,
  Sparkles as WandIcon,
  Coffee,
  Scissors,
  Utensils,
  Car,
  Shirt,
  Smartphone,
  ExternalLink,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Gem,
  Gift,
  Pizza,
  Cake,
  IceCream2,
  CupSoda,
  Flower2,
  Heart,
  Stethoscope,
  Dumbbell,
  Smile,
  Wrench,
  Camera,
  Glasses,
  Laptop,
  PawPrint,
  BookOpen,
  Briefcase,
  Trophy,
  Crown,
  Flame,
  Star,
  Trash2,
  AlertTriangle,
  X,
} from "lucide-react";
import { NICHE_PRESETS, PLANS_INFO } from "@/lib/constants";
import {
  computeMonthlySubscriptionFee,
  INSTALLATION_FEE_MAD,
  POINT_PRICE_MAD,
} from "@/lib/pricing";
import { getStandUrl } from "@/lib/urls";
import {
  GOOGLE_PLACE_ID_FINDER_URL,
  GOOGLE_REVIEW_URL_PREFIX,
  buildGoogleReviewUrl,
  extractCoordsFromMapsUrl,
  extractPlaceIdFromInput,
  extractPlaceIdFromUrl,
  isShortGoogleMapsUrl,
} from "@/lib/google-maps";
import WalletPassPreview from "@/components/WalletPassPreview";
import StandPreviewModal from "@/components/StandPreviewModal";

export const CUSTOM_NICHE_ICONS = [
  // تجزئة ومتاجر
  { id: "store", label: "متجر عام", icon: Store },
  { id: "shopping-bag", label: "حقائب وموضة", icon: ShoppingBag },
  { id: "shopping-cart", label: "سوبرماركت", icon: ShoppingCart },
  { id: "tag", label: "تخفيضات ومستلزمات", icon: Tag },
  { id: "gem", label: "مجوهرات وذهب", icon: Gem },
  { id: "gift", label: "هدايا وعطور", icon: Gift },

  // مقاهي ومطاعم
  { id: "coffee", label: "مقهى وكافيه", icon: Coffee },
  { id: "utensils", label: "مطعم ووجبات", icon: Utensils },
  { id: "pizza", label: "بيتزا وسناك", icon: Pizza },
  { id: "cake", label: "حلويات ومخبزة", icon: Cake },
  { id: "ice-cream-2", label: "مثلجات وآيس كريم", icon: IceCream2 },
  { id: "cup-soda", label: "عصائر ومشروبات", icon: CupSoda },

  // صحة وتجميل ورياضة
  { id: "scissors", label: "حلاقة وصالون", icon: Scissors },
  { id: "sparkles", label: "تجميل وعناية", icon: Sparkles },
  { id: "flower-2", label: "سبا وعناية طبيعية", icon: Flower2 },
  { id: "dumbbell", label: "نادي وجيم", icon: Dumbbell },
  { id: "stethoscope", label: "صيدلية وعيادة", icon: Stethoscope },
  { id: "smile", label: "طب أسنان", icon: Smile },
  { id: "heart", label: "صحة ورعاية", icon: Heart },

  // سيارات وخدمات وتقنية
  { id: "car", label: "لافاچ وسيارات", icon: Car },
  { id: "wrench", label: "صيانة وإصلاحات", icon: Wrench },
  { id: "shirt", label: "مصبانة وتنظيف", icon: Shirt },
  { id: "camera", label: "تصوير واستوديو", icon: Camera },
  { id: "glasses", label: "بصريات ونظارات", icon: Glasses },
  { id: "smartphone", label: "هواتف وإلكترونيات", icon: Smartphone },
  { id: "laptop", label: "حواسيب وإعلاميات", icon: Laptop },
  { id: "paw-print", label: "بيطري وحيوانات", icon: PawPrint },
  { id: "book-open", label: "مكتبة ووراقة", icon: BookOpen },
  { id: "briefcase", label: "خدمات واستشارات", icon: Briefcase },
  { id: "trophy", label: "أنشطة وبطولات", icon: Trophy },
  { id: "crown", label: "خدمات VIP", icon: Crown },
  { id: "flame", label: "شواء وطاقة", icon: Flame },
  { id: "star", label: "تميز عام", icon: Star },
];

interface MerchantFormData {
  id?: string;
  name: string;
  slug: string;
  niche: string;
  city: string;
  phone: string;
  pinCode: string;
  logoIcon: string;
  primaryColor: string;
  bgGradient: string;
  stampsRequired: number;
  rewardName: string;
  customerPrefix: string;
  loyaltyMode: string;
  cashbackType: "CURRENCY" | "POINTS";
  cashbackRate: number;
  welcomeCashback: number;
  minCashbackRedeem: number;
  pointsConversionPoints: number;
  pointsConversionAmount: number;
  vipCashbackBonus: number;
  currency: string;
  latitude: number | null;
  longitude: number | null;
  radarMessage: string;
  googleMapsUrl: string;
  plan: string;
  maxBranches: number;
  credits: number;
  autoWinback: boolean;
  autoReview: boolean;
  autoRadar: boolean;
  autoNearReward: boolean;
  allowMultiStamps: boolean;
  stampMethod: "MERCHANT_SCAN" | "CUSTOMER_QR";
  selfStampCooldownHours: number;
  isActive: boolean;
}

export interface SelfStampAdminInfo {
  selfStampUrl: string;
  todayDailyCode: string;
  moroccoDateLabel: string;
}

export interface AvailableQrStandOption {
  id: string;
  code: string;
  batchLabel: string | null;
  createdAt: string;
}

export interface LinkedQrStandInfo {
  id: string;
  code: string;
  branchName: string | null;
  batchLabel: string | null;
  scanCount: number;
  assignedAt: string | null;
}

interface MerchantFormProps {
  initialData?: Partial<MerchantFormData>;
  isEdit?: boolean;
  canManage?: boolean;
  canDelete?: boolean;
  availableStands?: AvailableQrStandOption[];
  linkedStands?: LinkedQrStandInfo[];
  selfStampInfo?: SelfStampAdminInfo | null;
}

export default function MerchantForm({
  initialData,
  isEdit = false,
  canManage = true,
  canDelete = true,
  availableStands = [],
  linkedStands = [],
  selfStampInfo = null,
}: MerchantFormProps) {
  const router = useRouter();

  const [formData, setFormData] = useState<MerchantFormData>({
    id: initialData?.id || "",
    name: initialData?.name || "",
    slug: initialData?.slug || "",
    niche: initialData?.niche || "cafe",
    city: initialData?.city || "الدار البيضاء",
    phone: initialData?.phone || "",
    pinCode: initialData?.pinCode || "1234",
    logoIcon: initialData?.logoIcon || "coffee",
    primaryColor: initialData?.primaryColor || "#5b3519",
    bgGradient:
      initialData?.bgGradient || "linear-gradient(150deg,#6b4226 0%,#3d2414 100%)",
    stampsRequired: initialData?.stampsRequired || 5,
    rewardName: initialData?.rewardName || "قهوة مجانية",
    customerPrefix: initialData?.customerPrefix || "عزيزي",
    loyaltyMode: initialData?.loyaltyMode || "BOTH",
    cashbackType: initialData?.cashbackType === "POINTS" ? "POINTS" : "CURRENCY",
    cashbackRate:
      initialData?.cashbackRate ??
      (initialData?.cashbackType === "POINTS" ? 2 : 10),
    welcomeCashback: initialData?.welcomeCashback ?? 5,
    minCashbackRedeem: initialData?.minCashbackRedeem ?? 0,
    pointsConversionPoints: initialData?.pointsConversionPoints ?? 100,
    pointsConversionAmount: initialData?.pointsConversionAmount ?? 10,
    vipCashbackBonus:
      initialData?.vipCashbackBonus ??
      (initialData?.cashbackType === "POINTS" ? 0 : 5),
    currency: initialData?.currency || "DH",
    latitude: initialData?.latitude ?? null,
    longitude: initialData?.longitude ?? null,
    radarMessage:
      initialData?.radarMessage ||
      "أنت بالقرب منا! تفضل بزيارتنا وبطاقتك جاهزة لجمع الأختام والكاش باك.",
    googleMapsUrl: initialData?.googleMapsUrl || "",
    plan: initialData?.plan || "GROWTH",
    maxBranches: initialData?.maxBranches ?? (initialData?.plan === "MULTI" ? 3 : 1),
    credits: initialData?.credits ?? 1000,
    autoWinback: initialData?.autoWinback ?? true,
    autoReview: initialData?.autoReview ?? true,
    autoRadar: initialData?.autoRadar ?? true,
    autoNearReward: initialData?.autoNearReward ?? false,
    allowMultiStamps: initialData?.allowMultiStamps ?? false,
    stampMethod:
      initialData?.stampMethod === "CUSTOMER_QR" ? "CUSTOMER_QR" : "MERCHANT_SCAN",
    selfStampCooldownHours: initialData?.selfStampCooldownHours ?? 12,
    isActive: initialData?.isActive ?? true,
  });

  const [selfStampQrPreview, setSelfStampQrPreview] = useState<string>("");
  const [copiedSelfStampUrl, setCopiedSelfStampUrl] = useState<boolean>(false);
  const unifiedCounterQrUrl =
    isEdit && formData.slug ? getJoinUrl(formData.slug) : selfStampInfo?.selfStampUrl || "";

  useEffect(() => {
    const url = unifiedCounterQrUrl;
    if (!url) {
      setSelfStampQrPreview("");
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "H",
      color: {
        dark: "#161514",
        light: "#FFFFFF",
      },
    })
      .then((dataUrl) => {
        if (!cancelled) setSelfStampQrPreview(dataUrl);
      })
      .catch((err) => console.warn("Unified QR preview warning:", err));
    return () => {
      cancelled = true;
    };
  }, [unifiedCounterQrUrl]);

  const handleDownloadSelfStampQr = async () => {
    if (!unifiedCounterQrUrl) return;
    try {
      const highRes = await QRCode.toDataURL(unifiedCounterQrUrl, {
        width: 1024,
        margin: 2,
        errorCorrectionLevel: "H",
        color: {
          dark: "#000000",
          light: "#FFFFFF",
        },
      });
      const link = document.createElement("a");
      link.href = highRes;
      link.download = `walink-unified-qr-${formData.slug || "store"}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.warn("Download unified QR failed:", err);
    }
  };

  const handleCopySelfStampUrl = async () => {
    if (!unifiedCounterQrUrl) return;
    try {
      await navigator.clipboard.writeText(unifiedCounterQrUrl);
      setCopiedSelfStampUrl(true);
      setTimeout(() => setCopiedSelfStampUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isStandModalOpen, setIsStandModalOpen] = useState<boolean>(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState<boolean>(false);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState<string>("");
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDeleting) {
        setIsDeleteModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDeleteModalOpen, isDeleting]);

  const expectedDeleteSlug = (initialData?.slug || formData.slug || "").trim();
  const isDeleteSlugMatched =
    expectedDeleteSlug.length > 0 &&
    confirmDeleteSlug.trim().toLowerCase() === expectedDeleteSlug.toLowerCase();

  const handleDeleteMerchant = async () => {
    if (!isEdit || !initialData?.id || !isDeleteSlugMatched || isDeleting) {
      return;
    }

    setIsDeleting(true);
    setDeleteError(null);

    try {
      const res = await fetch(`/api/admin/merchants/${encodeURIComponent(initialData.id)}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(20000),
      });

      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };

      if (!res.ok || !data.success) {
        throw new Error(data.error || "تعذر حذف المتجر، يرجى المحاولة مرة أخرى.");
      }

      setIsDeleteModalOpen(false);
      router.push("/admin");
      router.refresh();
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "حدث خطأ غير متوقع أثناء حذف المتجر.";
      setDeleteError(msg);
      setIsDeleting(false);
    }
  };
  const [previewStamps, setPreviewStamps] = useState<number>(3);
  const [previewLoyaltyType, setPreviewLoyaltyType] = useState<"STAMPS" | "CASHBACK">("STAMPS");
  const [standMode, setStandMode] = useState<"AUTO" | "PREGENERATED">("AUTO");
  const [selectedStandId, setSelectedStandId] = useState<string>("");
  const [standBranchName, setStandBranchName] = useState<string>("");
  const [standSearchQuery, setStandSearchQuery] = useState<string>("");
  const [selectedStandQrUrl, setSelectedStandQrUrl] = useState<string>("");

  const initialExtractedPlaceId = extractPlaceIdFromUrl(
    initialData?.googleMapsUrl || ""
  );
  const [reviewLinkMode, setReviewLinkMode] = useState<"PLACE_ID" | "CUSTOM_URL">(
    initialData?.googleMapsUrl?.trim() && !initialExtractedPlaceId
      ? "CUSTOM_URL"
      : "PLACE_ID"
  );
  const [placeIdInput, setPlaceIdInput] = useState<string>(
    initialExtractedPlaceId
  );
  const [mapsExtractUrl, setMapsExtractUrl] = useState<string>("");
  const [resolvingMaps, setResolvingMaps] = useState<boolean>(false);
  const [detectingGps, setDetectingGps] = useState<boolean>(false);
  const [mapsFeedback, setMapsFeedback] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const handlePlaceIdChange = (rawValue: string) => {
    const cleanPlaceId = extractPlaceIdFromInput(rawValue);
    setPlaceIdInput(cleanPlaceId);
    setFormData((prev) => ({
      ...prev,
      googleMapsUrl: cleanPlaceId ? buildGoogleReviewUrl(cleanPlaceId) : "",
    }));
  };

  const applyExtractedCoords = (
    lat: number,
    lng: number,
    detectedPlaceId?: string | null,
    successMsg?: string
  ) => {
    setFormData((prev) => {
      const nextGoogleMapsUrl =
        !prev.googleMapsUrl && detectedPlaceId
          ? buildGoogleReviewUrl(detectedPlaceId)
          : prev.googleMapsUrl;
      return {
        ...prev,
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lng.toFixed(6)),
        googleMapsUrl: nextGoogleMapsUrl,
      };
    });
    if (detectedPlaceId && !placeIdInput) {
      setPlaceIdInput(detectedPlaceId);
      setReviewLinkMode("PLACE_ID");
    }
    setMapsFeedback({
      type: "success",
      text:
        successMsg ||
        `تم استخراج الإحداثيات بنجاح (${lat.toFixed(6)}, ${lng.toFixed(6)})`,
    });
  };

  const handleExtractFromMapsUrl = async (
    rawInputUrl: string,
    forceServer = false
  ) => {
    const trimmed = rawInputUrl.trim();
    if (!trimmed) {
      if (forceServer) {
        setMapsFeedback({
          type: "error",
          text: "يرجى لصق رابط المتجر من خرائط Google أولاً.",
        });
      }
      return;
    }

    setMapsFeedback(null);

    const localCoords = extractCoordsFromMapsUrl(trimmed);
    const localPlaceId = extractPlaceIdFromUrl(trimmed);

    if (localCoords) {
      applyExtractedCoords(
        localCoords.lat,
        localCoords.lng,
        localPlaceId || null
      );
      return;
    }

    if (!forceServer && !isShortGoogleMapsUrl(trimmed)) {
      return;
    }

    setResolvingMaps(true);
    try {
      const res = await fetch("/api/admin/maps/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as {
        lat?: number;
        lng?: number;
        placeId?: string | null;
        error?: string;
      };

      if (!res.ok || typeof data.lat !== "number" || typeof data.lng !== "number") {
        setMapsFeedback({
          type: "error",
          text:
            data.error ||
            "تعذر استخراج الإحداثيات من هذا الرابط. جرب رابطاً آخر أو استخدم GPS.",
        });
        return;
      }

      applyExtractedCoords(
        data.lat,
        data.lng,
        data.placeId || localPlaceId || null,
        `تم فك الرابط واستخراج الإحداثيات بنجاح (${data.lat.toFixed(6)}, ${data.lng.toFixed(6)})`
      );
    } catch (err: unknown) {
      setMapsFeedback({
        type: "error",
        text:
          err instanceof Error
            ? "انتهت مهلة الاتصال أثناء قراءة الرابط، حاول مجدداً."
            : "تعذر معالجة الرابط حالياً.",
      });
    } finally {
      setResolvingMaps(false);
    }
  };

  const handleResolveFromPlaceId = async () => {
    const cleanId = extractPlaceIdFromInput(placeIdInput);
    if (!cleanId) {
      setMapsFeedback({
        type: "error",
        text: "أدخل معرف Place ID أولاً قبل محاولة جلب الإحداثيات.",
      });
      return;
    }

    setMapsFeedback(null);
    setResolvingMaps(true);
    try {
      const res = await fetch("/api/admin/maps/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeId: cleanId }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as {
        lat?: number | null;
        lng?: number | null;
        needsApiKey?: boolean;
        message?: string;
        error?: string;
      };

      if (data.needsApiKey) {
        setMapsFeedback({
          type: "info",
          text:
            data.message ||
            "جلب الإحداثيات من Place ID لوحده يتطلب مفتاح Google Places API. الصق رابط المتجر من خرائط Google في الأعلى للاستخراج الفوري مجاناً.",
        });
        return;
      }

      if (!res.ok || typeof data.lat !== "number" || typeof data.lng !== "number") {
        setMapsFeedback({
          type: "error",
          text: data.error || "تعذر جلب الإحداثيات لهذا الـ Place ID.",
        });
        return;
      }

      applyExtractedCoords(data.lat, data.lng, cleanId);
    } catch {
      setMapsFeedback({
        type: "error",
        text: "تعذر الاتصال بالخادم لجلب الإحداثيات.",
      });
    } finally {
      setResolvingMaps(false);
    }
  };

  const handleDetectCurrentGps = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setMapsFeedback({
        type: "error",
        text: "المتصفح الحالي لا يدعم تحديد الموقع الجغرافي (GPS).",
      });
      return;
    }

    setMapsFeedback(null);
    setDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDetectingGps(false);
        applyExtractedCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          null,
          `تم التقاط موقعك الحالي بنجاح (${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)})`
        );
      },
      () => {
        setDetectingGps(false);
        setMapsFeedback({
          type: "error",
          text: "تعذر الوصول لموقعك. يرجى السماح بصلاحية الموقع أو لصق رابط خرائط Google.",
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const selectedStand = useMemo(
    () => availableStands.find((stand) => stand.id === selectedStandId) || null,
    [availableStands, selectedStandId]
  );

  const filteredAvailableStands = useMemo(() => {
    const q = standSearchQuery.trim().toLowerCase();
    if (!q) return availableStands;
    return availableStands.filter(
      (stand) =>
        stand.code.toLowerCase().includes(q) ||
        (stand.batchLabel || "").toLowerCase().includes(q)
    );
  }, [availableStands, standSearchQuery]);

  useEffect(() => {
    if (standMode !== "PREGENERATED" || !selectedStand) {
      setSelectedStandQrUrl("");
      return;
    }

    let cancelled = false;
    QRCode.toDataURL(getStandUrl(selectedStand.code), {
      width: 240,
      margin: 1,
      errorCorrectionLevel: "H",
      color: {
        dark: "#161514",
        light: "#FFFFFF",
      },
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setSelectedStandQrUrl(dataUrl);
        }
      })
      .catch((err) => {
        console.warn("Stand QR preview generation warning:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [standMode, selectedStand]);

  // Auto-slug generator on name change if not manually edited in create mode
  const handleNameChange = (val: string) => {
    const slugified = val
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
      .replace(/[^\w\u0600-\u06FF-]+/g, "")
      .replace(/--+/g, "-");

    setFormData((prev) => ({
      ...prev,
      name: val,
      slug: isEdit ? prev.slug : slugified || prev.slug,
    }));
  };

  // Niche preset selector chip
  const handleNicheSelect = (nicheKey: string) => {
    const preset = NICHE_PRESETS[nicheKey];
    if (!preset) return;

    setFormData((prev) => ({
      ...prev,
      niche: preset.id,
      logoIcon:
        preset.id === "other" &&
        prev.logoIcon &&
        prev.logoIcon !== "coffee" &&
        prev.logoIcon !== "scissors" &&
        prev.logoIcon !== "utensils" &&
        prev.logoIcon !== "car" &&
        prev.logoIcon !== "sparkles" &&
        prev.logoIcon !== "shirt"
          ? prev.logoIcon
          : preset.icon,
      primaryColor: preset.color,
      bgGradient: preset.gradient,
      rewardName: prev.name ? prev.rewardName : preset.reward,
      customerPrefix: preset.prefix,
      stampsRequired: preset.stamps,
      radarMessage: preset.radar,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const url = isEdit
        ? `/api/admin/merchants/${formData.id}`
        : `/api/admin/merchants`;
      const method = isEdit ? "PATCH" : "POST";

      const payload = isEdit
        ? formData
        : {
            ...formData,
            standId:
              standMode === "PREGENERATED" && selectedStandId
                ? selectedStandId
                : null,
            standBranchName:
              standMode === "PREGENERATED" && selectedStandId
                ? standBranchName.trim() || null
                : null,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "فشل حفظ بيانات المحل");
      }

      router.push("/admin");
      router.refresh();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("وقع خطأ غير متوقع أثناء الحفظ");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb Navigation */}
      <div className="flex items-center gap-2 text-xs text-[#161514]/65">
        <Link href="/admin" className="hover:text-[#DA5004] transition font-medium">
          لوحة الإدارة
        </Link>
        <ChevronRight className="w-3.5 h-3.5 rotate-180" />
        <span className="text-[#161514] font-semibold">
          {isEdit ? `تعديل محل: ${formData.name}` : "إضافة محل تجاري جديد"}
        </span>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Split-Screen Layout: Form on Right, Live iPhone & Stand Preview on Left */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start text-[#161514]">
        {/* Right Column: Form Inputs + Danger Zone (7 cols on lg) */}
        <div className="lg:col-span-7 space-y-6">
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Section 1: Niche Preset Chips */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
            <div>
              <label className="text-xs font-bold text-[#161514] block">
                1. اختر نوع النشاط التجاري (Niche):
              </label>
              <p className="text-[11px] text-[#161514]/65 mt-0.5">
                اختيار النشاط يطبق تلقائياً الألوان الرسمية، الأيقونة، والمكافأة المقترحة.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {Object.values(NICHE_PRESETS).map((preset) => {
                const isSelected = formData.niche === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleNicheSelect(preset.id)}
                    className={`p-3 rounded-2xl border text-right transition flex items-center gap-2.5 ${
                      isSelected
                        ? "bg-[#F85B04]/10 border-[#F85B04] text-[#161514] font-bold shadow-sm ring-1 ring-[#F85B04]"
                        : "bg-[#EFEAE4] border-[#161514]/15 hover:bg-[#E5DFD7] text-[#161514]/65"
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: preset.color }}
                    />
                    <span className="text-xs font-semibold">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Custom Niche Icon Picker (Only when "نشاط تجاري آخر" is selected) */}
            {formData.niche === "other" && (
              <div className="pt-3 border-t border-[#161514]/10 space-y-2.5 animate-in fade-in duration-200">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#161514]">
                    <Sparkles className="w-4 h-4 text-[#DA5004]" />
                    <span>اختر أيقونة النشاط التجاري (Icon Picker):</span>
                  </div>
                  <span className="text-[11px] text-[#161514]/65 bg-[#EFEAE4] px-2.5 py-0.5 rounded-lg border border-[#161514]/15">
                    الأيقونة المحددة: <span className="font-mono font-bold text-[#DA5004]">{formData.logoIcon || "store"}</span>
                  </span>
                </div>
                <p className="text-[11px] text-[#161514]/65">
                  ستظهر هذه الأيقونة في أعلى بطاقة العميل وداخل خانات الطوابع بدلاً من الأرقام التقليدية.
                </p>

                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 pt-1 max-h-60 overflow-y-auto p-1.5 border border-[#161514]/10 rounded-2xl bg-[#EFEAE4]">
                  {CUSTOM_NICHE_ICONS.map((item) => {
                    const IconComp = item.icon;
                    const isIconSelected =
                      formData.logoIcon?.toLowerCase() === item.id.toLowerCase() ||
                      formData.logoIcon?.toLowerCase().replace(/[\s_-]+/g, "") === item.id.toLowerCase().replace(/[\s_-]+/g, "");
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setFormData((prev) => ({ ...prev, logoIcon: item.id }))}
                        className={`p-2.5 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1.5 ${
                          isIconSelected
                            ? "bg-[#F85B04]/15 border-[#F85B04] text-[#DA5004] font-bold shadow-sm ring-2 ring-[#F85B04]"
                            : "bg-white border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] hover:border-[#CBD5E1]"
                        }`}
                        title={item.label}
                      >
                        <IconComp className={`w-5 h-5 flex-shrink-0 ${isIconSelected ? "text-[#DA5004]" : "text-[#64748B]"}`} />
                        <span className="text-[10px] leading-tight truncate w-full text-center">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Basic Merchant Information */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-[#161514] pb-2 border-b border-[#161514]/10 flex items-center gap-2">
              <Store className="w-4 h-4 text-[#DA5004]" />
              <span>2. البيانات الأساسية للمحل</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  اسم المحل التجاري *
                </label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="مثلاً: Café Atlas أو صالون أنس"
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  رابط المحل (Slug) *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={formData.slug}
                    onChange={(e) =>
                      setFormData({ ...formData, slug: e.target.value })
                    }
                    placeholder="cafe-atlas"
                    className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#161514] font-mono dir-ltr text-left focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                  />
                  <span className="absolute right-3 top-2.5 text-[11px] text-[#161514]/65">
                    walink.ma/join/
                  </span>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  المدينة
                </label>
                <input
                  type="text"
                  value={formData.city}
                  onChange={(e) =>
                    setFormData({ ...formData, city: e.target.value })
                  }
                  placeholder="الدار البيضاء، الرباط، مراكش..."
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  رقم هاتف صاحب المحل
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  pattern="[0-9]*"
                  value={formData.phone || ""}
                  onChange={(e) =>
                    setFormData({ ...formData, phone: e.target.value })
                  }
                  placeholder="0661123456"
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#161514] font-mono dir-ltr text-left focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 flex items-center justify-between">
                  <span>
                    {formData.plan === "MULTI" || (formData.maxBranches ?? 1) > 1
                      ? "رمز الدخول السري للمدير (Owner Master PIN)"
                      : "رمز الدخول السري (PIN Code)"}
                  </span>
                  {(formData.plan === "MULTI" || (formData.maxBranches ?? 1) > 1) && (
                    <span className="text-[10px] text-[#DA5004] font-bold">صلاحية كاملة</span>
                  )}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={formData.pinCode}
                  onChange={(e) =>
                    setFormData({ ...formData, pinCode: e.target.value })
                  }
                  placeholder="1234"
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#DA5004] font-mono font-bold tracking-widest text-center focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                />
                {(formData.plan === "MULTI" || (formData.maxBranches ?? 1) > 1) && (
                  <p className="text-[10px] text-[#161514]/65 mt-1">
                    كود خاص بصاحب المشروع لإدارة الفروع ونظام الولاء (من 4 إلى 6 أرقام).
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  لقب مخاطبة الزبون
                </label>
                <select
                  value={formData.customerPrefix}
                  onChange={(e) =>
                    setFormData({ ...formData, customerPrefix: e.target.value })
                  }
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#161514] focus:outline-none focus:border-[#F85B04] transition"
                >
                  <option value="آ السي">آ السي (للرجال / عام)</option>
                  <option value="آ لالة">آ لالة (للنساء / صالونات تجميل)</option>
                  <option value="عزيزي الزبون">عزيزي الزبون (رسمي)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: Loyalty Card & Reward Rules */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-[#161514] pb-2 border-b border-[#161514]/10 flex items-center gap-2">
              <Award className="w-4 h-4 text-[#DA5004]" />
              <span>3. إعدادات برنامج الولاء والمكافآت (أختام / كاش باك)</span>
            </h3>

            {/* Loyalty Mode Selector */}
            <div className="space-y-1.5 pb-3 border-b border-[#161514]/10">
              <label className="text-xs font-semibold text-[#161514] block">
                نظام الولاء المعتمد للمتجر:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  {
                    id: "BOTH",
                    label: "النظامان معاً",
                    sub: "العميل يختار عند التسجيل",
                  },
                  {
                    id: "STAMPS",
                    label: "نظام الأختام فقط",
                    sub: "اجمع أختام واحصل على مكافأة",
                  },
                  {
                    id: "CASHBACK",
                    label: "نظام الكاش باك فقط",
                    sub: "استرجع نسبة % من كل فاتورة",
                  },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() =>
                      setFormData({ ...formData, loyaltyMode: mode.id })
                    }
                    className={`p-3 rounded-2xl border text-start transition ${
                      formData.loyaltyMode === mode.id
                        ? "bg-[#F85B04]/10 border-[#F85B04] text-[#161514] ring-1 ring-[#F85B04] font-bold"
                        : "bg-[#EFEAE4] border-[#161514]/15 text-[#161514]/65 hover:bg-[#E5DFD7]"
                    }`}
                  >
                    <span className="font-bold text-xs block text-[#161514]">
                      {mode.label}
                    </span>
                    <span className="text-[10px] text-[#161514]/65">{mode.sub}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Cashback Specific Fields (If BOTH or CASHBACK) */}
            {(formData.loyaltyMode === "BOTH" ||
              formData.loyaltyMode === "CASHBACK") && (
              <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200 space-y-4">
                {/* Currency (%) vs Points (per 10 DH) Switcher */}
                <div className="space-y-2">
                  <span className="text-xs font-bold text-[#161514] block">
                    نوع احتساب الكاش باك:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          cashbackType: "CURRENCY",
                          cashbackRate:
                            prev.cashbackType === "POINTS" && prev.cashbackRate < 1
                              ? 10
                              : Math.min(50, Math.max(1, prev.cashbackRate || 10)),
                          vipCashbackBonus:
                            prev.cashbackType === "POINTS" && prev.vipCashbackBonus === 0
                              ? 5
                              : prev.vipCashbackBonus,
                        }));
                      }}
                      className={`min-h-[48px] p-3 rounded-xl border text-start transition cursor-pointer ${
                        formData.cashbackType === "CURRENCY"
                          ? "bg-white border-[#F85B04] ring-1 ring-[#F85B04] shadow-sm"
                          : "bg-white/60 border-[#161514]/15 hover:bg-white"
                      }`}
                    >
                      <span className="font-bold text-xs text-[#161514] block">
                        💵 بالعملة (نسبة مئوية %)
                      </span>
                      <span className="text-[10px] text-[#161514]/65 block mt-0.5">
                        يسترجع الزبون نسبة % من قيمة الفاتورة بالـ {formData.currency}.
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFormData((prev) => ({
                          ...prev,
                          cashbackType: "POINTS",
                          cashbackRate:
                            prev.cashbackType === "CURRENCY"
                              ? 2
                              : Math.max(0.5, prev.cashbackRate || 2),
                          vipCashbackBonus:
                            prev.cashbackType === "CURRENCY" && prev.vipCashbackBonus === 5
                              ? 0
                              : prev.vipCashbackBonus,
                        }));
                      }}
                      className={`min-h-[48px] p-3 rounded-xl border text-start transition cursor-pointer ${
                        formData.cashbackType === "POINTS"
                          ? "bg-white border-[#F85B04] ring-1 ring-[#F85B04] shadow-sm"
                          : "bg-white/60 border-[#161514]/15 hover:bg-white"
                      }`}
                    >
                      <span className="font-bold text-xs text-[#161514] block">
                        🪙 بالنقاط (كل 10 {formData.currency} = X نقطة)
                      </span>
                      <span className="text-[10px] text-[#161514]/65 block mt-0.5">
                        يجمع الزبون نقاطاً على كل 10 {formData.currency} ويحولها لخصم نقدي.
                      </span>
                    </button>
                  </div>
                </div>

                {/* Preset Pills for Points mode */}
                {formData.cashbackType === "POINTS" && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-amber-900 block">
                      اختر عدد النقاط مقابل كل 10 {formData.currency}:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 2, 3, 5, 10].map((pts) => (
                        <button
                          key={pts}
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({ ...prev, cashbackRate: pts }))
                          }
                          className={`min-h-[44px] px-3.5 py-1.5 rounded-xl border text-xs font-mono font-bold tabular-nums transition cursor-pointer ${
                            Number(formData.cashbackRate) === pts
                              ? "bg-[#F85B04] text-white border-[#F85B04] shadow-sm"
                              : "bg-white border-[#161514]/15 text-[#161514] hover:bg-[#EFEAE4]"
                          }`}
                        >
                          {pts} {pts === 1 ? "نقطة" : "نقاط"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label
                      htmlFor="admin-cashback-rate"
                      className="text-[11px] font-semibold text-amber-900 mb-1 block"
                    >
                      {formData.cashbackType === "POINTS"
                        ? `نقاط لكل 10 ${formData.currency} *`
                        : "نسبة الكاش باك (%) *"}
                    </label>
                    <input
                      id="admin-cashback-rate"
                      type="number"
                      inputMode="decimal"
                      min={formData.cashbackType === "POINTS" ? "0.5" : "1"}
                      max={formData.cashbackType === "POINTS" ? "1000" : "50"}
                      step={formData.cashbackType === "POINTS" ? "0.5" : "1"}
                      value={formData.cashbackRate}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          cashbackRate:
                            parseFloat(e.target.value) ||
                            (formData.cashbackType === "POINTS" ? 2 : 10),
                        })
                      }
                      className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-welcome-cashback"
                      className="text-[11px] font-semibold text-amber-900 mb-1 block"
                    >
                      {formData.cashbackType === "POINTS"
                        ? "نقاط الترحيب عند التسجيل (نقطة)"
                        : `هدية الترحيب (${formData.currency})`}
                    </label>
                    <input
                      id="admin-welcome-cashback"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={formData.welcomeCashback}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          welcomeCashback: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                    />
                    {formData.cashbackType === "POINTS" && formData.welcomeCashback > 0 && (
                      <span className="text-[10px] text-amber-800 font-semibold mt-0.5 block tabular-nums">
                        ≈{" "}
                        {convertPointsToCurrencyValue(
                          formData.welcomeCashback,
                          formData.pointsConversionPoints,
                          formData.pointsConversionAmount
                        ).toFixed(2)}{" "}
                        {formData.currency}
                      </span>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="admin-min-cashback-redeem"
                      className="text-[11px] font-semibold text-amber-900 mb-1 block"
                    >
                      {formData.cashbackType === "POINTS"
                        ? "الحد الأدنى للاستبدال (نقطة)"
                        : `الحد الأدنى للصرف (${formData.currency})`}
                    </label>
                    <input
                      id="admin-min-cashback-redeem"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={formData.minCashbackRedeem}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          minCashbackRedeem: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                    />
                    {formData.cashbackType === "POINTS" && formData.minCashbackRedeem > 0 && (
                      <span className="text-[10px] text-amber-800 font-semibold mt-0.5 block tabular-nums">
                        ≈{" "}
                        {convertPointsToCurrencyValue(
                          formData.minCashbackRedeem,
                          formData.pointsConversionPoints,
                          formData.pointsConversionAmount
                        ).toFixed(2)}{" "}
                        {formData.currency}
                      </span>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="admin-vip-cashback-bonus"
                      className="text-[11px] font-semibold text-amber-900 mb-1 block"
                    >
                      {formData.cashbackType === "POINTS"
                        ? `نقاط VIP إضافية / 10 ${formData.currency}`
                        : "نسبة VIP الإضافية (%)"}
                    </label>
                    <input
                      id="admin-vip-cashback-bonus"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.5"
                      value={formData.vipCashbackBonus}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          vipCashbackBonus: Math.max(0, parseFloat(e.target.value) || 0),
                        })
                      }
                      className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                    />
                  </div>
                </div>

                {/* Points Conversion Rule (every X points = Y currency discount) */}
                {formData.cashbackType === "POINTS" && (
                  <div className="p-3.5 rounded-xl bg-white border border-amber-300 space-y-2.5">
                    <span className="text-xs font-bold text-[#161514] block">
                      قيمة النقاط عند الدفع والخصم (كل X نقطة = Y {formData.currency}):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="admin-conv-points"
                          className="text-[11px] font-semibold text-[#161514]/75 mb-1 block"
                        >
                          عدد النقاط (مثال: 100 نقطة):
                        </label>
                        <input
                          id="admin-conv-points"
                          type="number"
                          inputMode="decimal"
                          min="1"
                          step="1"
                          value={formData.pointsConversionPoints}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              pointsConversionPoints: Math.max(1, parseFloat(e.target.value) || 100),
                            })
                          }
                          className="w-full min-h-[44px] bg-[#EFEAE4]/60 border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="admin-conv-amount"
                          className="text-[11px] font-semibold text-[#161514]/75 mb-1 block"
                        >
                          تساوي بالـ {formData.currency} (مثال: 10):
                        </label>
                        <input
                          id="admin-conv-amount"
                          type="number"
                          inputMode="decimal"
                          min="0.5"
                          step="0.5"
                          value={formData.pointsConversionAmount}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              pointsConversionAmount: Math.max(0.5, parseFloat(e.target.value) || 10),
                            })
                          }
                          className="w-full min-h-[44px] bg-[#EFEAE4]/60 border border-[#161514]/15 rounded-xl px-3 py-2 text-base font-mono text-[#161514] tabular-nums focus:outline-none focus:border-[#F85B04]"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] font-semibold text-[#DA5004] bg-[#F85B04]/10 px-3 py-2 rounded-lg tabular-nums">
                      مثال حي: فاتورة بـ 100 {formData.currency} تكسب الزبون{" "}
                      {formatCleanNumber(
                        calculateCashbackEarned(100, formData, false).earned
                      )}{" "}
                      نقطة (قيمتها{" "}
                      {convertPointsToCurrencyValue(
                        calculateCashbackEarned(100, formData, false).earned,
                        formData.pointsConversionPoints,
                        formData.pointsConversionAmount
                      ).toFixed(2)}{" "}
                      {formData.currency}) • كل {formatCleanNumber(formData.pointsConversionPoints)}{" "}
                      نقطة = {formatCleanNumber(formData.pointsConversionAmount)} {formData.currency}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  عدد الأختام للحصول على المكافأة ({formData.stampsRequired})
                </label>
                <input
                  type="range"
                  min="3"
                  max="10"
                  value={formData.stampsRequired}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      stampsRequired: parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full accent-[#F85B04] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-[#161514]/65 font-mono mt-1">
                  <span>3 أختام</span>
                  <span>5 (موصى به)</span>
                  <span>10 أختام</span>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  اسم المكافأة المجانية *
                </label>
                <input
                  type="text"
                  required
                  value={formData.rewardName}
                  onChange={(e) =>
                    setFormData({ ...formData, rewardName: e.target.value })
                  }
                  placeholder="قهوة مجانية، حلاقة مجانية، وجبة مجانية..."
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-amber-800 font-bold focus:outline-none focus:border-amber-400 focus:bg-white transition"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  اللون الأساسي للبطاقة
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={formData.primaryColor}
                    onChange={(e) =>
                      setFormData({ ...formData, primaryColor: e.target.value })
                    }
                    className="w-10 h-10 rounded-xl bg-transparent border-0 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={formData.primaryColor}
                    onChange={(e) =>
                      setFormData({ ...formData, primaryColor: e.target.value })
                    }
                    aria-label="قيمة اللون الأساسي Hex"
                    className="flex-1 bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3 py-2 text-xs font-mono text-[#161514]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 block">
                  تدرج خلفية البطاقة (CSS Gradient)
                </label>
                <input
                  type="text"
                  value={formData.bgGradient}
                  onChange={(e) =>
                    setFormData({ ...formData, bgGradient: e.target.value })
                  }
                  placeholder="linear-gradient(...)"
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs font-mono text-[#161514] focus:outline-none focus:border-[#F85B04] focus:bg-white"
                />
              </div>
            </div>
          </div>

          {/* Section 4: Monthly Plan, Branch Pricing & Postpaid Points */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#161514]/10">
              <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-500" />
                <span>4. باقة الاشتراك الشهري وإدارة الفروع</span>
              </h3>
              <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                <span className="text-[11px] font-bold text-emerald-900">
                  الاشتراك الشهري المحسوب:
                </span>
                <span className="text-xs font-black font-mono text-[#DA5004]">
                  {computeMonthlySubscriptionFee(formData.plan, formData.maxBranches)} DH / شهر
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {Object.values(PLANS_INFO).map((plan) => {
                const isSelected = formData.plan === plan.name;
                return (
                  <button
                    key={plan.name}
                    type="button"
                    onClick={() =>
                      setFormData((prev) => {
                        if (plan.name === "STARTER") {
                          return {
                            ...prev,
                            plan: "STARTER",
                            maxBranches: 1,
                            autoRadar: false,
                            autoReview: false,
                          };
                        }
                        if (plan.name === "MULTI") {
                          return {
                            ...prev,
                            plan: "MULTI",
                            maxBranches: Math.max(2, prev.maxBranches || 2),
                            autoRadar: true,
                            autoReview: true,
                          };
                        }
                        return {
                          ...prev,
                          plan: "GROWTH",
                          maxBranches: 1,
                          autoRadar: true,
                          autoReview: true,
                        };
                      })
                    }
                    className={`p-4 rounded-2xl border text-right transition ${
                      isSelected
                        ? "bg-[#F85B04]/10 border-[#F85B04] text-[#161514] shadow-sm ring-1 ring-[#F85B04]"
                        : "bg-[#EFEAE4] border-[#161514]/15 hover:bg-[#E5DFD7] text-[#161514]/65"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-sm text-[#161514]">{plan.name}</span>
                      <span className="text-[11px] text-[#DA5004] font-bold">
                        {plan.price}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#161514]/65 block">
                      {plan.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {formData.plan === "STARTER" && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                تنبيه باقة 149 درهم: هذه الباقة لا تشمل رادار 100 متر على شاشات القفل ولا محرك تقييمات Google Maps.
              </div>
            )}

            <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-[#161514] mb-1.5 flex items-center justify-between">
                  <span>عدد الفروع المسموح بها (maxBranches) *</span>
                  <span className="text-[10px] text-[#DA5004] font-bold">
                    +100 درهم لكل فرع إضافي
                  </span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={formData.plan === "MULTI" ? 2 : 1}
                  max="50"
                  value={formData.maxBranches}
                  onChange={(e) => {
                    const nextBranches = Math.max(1, parseInt(e.target.value, 10) || 1);
                    setFormData((prev) => ({
                      ...prev,
                      maxBranches: nextBranches,
                      plan:
                        nextBranches > 1
                          ? "MULTI"
                          : prev.plan === "STARTER"
                          ? "STARTER"
                          : "GROWTH",
                      ...(nextBranches > 1 ? { autoRadar: true, autoReview: true } : {}),
                    }));
                  }}
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#DA5004] font-mono font-bold focus:outline-none focus:border-[#F85B04] focus:bg-white"
                />
                <p className="text-[10px] text-[#161514]/65 mt-1">
                  يتغير الاشتراك الشهري تلقائياً (1 فرع = 199 درهم أو 149 للأساسية | فرعان = 299 درهم | 3 فروع = 399 درهم...).
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 space-y-1 text-xs">
                <span className="font-bold text-[#161514] block">ملخص الفوترة الشهرية:</span>
                <div className="flex justify-between text-[11px] text-[#161514]/65">
                  <span>الاشتراك الشهري:</span>
                  <span className="font-mono font-bold text-[#DA5004]">
                    {computeMonthlySubscriptionFee(formData.plan, formData.maxBranches)} DH
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-[#161514]/65">
                  <span>ثمن التثبيت (أول شهر فقط):</span>
                  <span className="font-mono font-bold text-[#161514]">
                    {INSTALLATION_FEE_MAD} DH
                  </span>
                </div>
                <div className="flex justify-between text-[11px] text-[#161514]/65">
                  <span>احتساب النقاط (آخر الشهر):</span>
                  <span className="font-mono font-bold text-amber-700">
                    {POINT_PRICE_MAD} DH / نقطة
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 5: Radar Geofencing & Google Maps */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-[#161514] pb-2 border-b border-[#161514]/10 flex items-center gap-2">
              <Radio className="w-4 h-4 text-[#DA5004]" />
              <span>5. رادار المحيط (100m Radar) ومراجعات Google Maps</span>
            </h3>

            {/* Smart Google Maps URL Coordinates Extractor & GPS */}
            <div className="p-4 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="gmaps-extract-url"
                  className="text-xs font-bold text-[#161514] flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#DA5004]" />
                  <span>استخراج الإحداثيات تلقائياً من رابط المتجر على Google Maps</span>
                </label>

                <button
                  type="button"
                  onClick={handleDetectCurrentGps}
                  disabled={detectingGps}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  {detectingGps ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#DA5004]" />
                  ) : (
                    <LocateFixed className="w-3.5 h-3.5 text-[#DA5004]" />
                  )}
                  <span>{detectingGps ? "جاري الالتقاط..." : "موقعي الآن (GPS)"}</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="gmaps-extract-url"
                  type="url"
                  value={mapsExtractUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setMapsExtractUrl(val);
                    void handleExtractFromMapsUrl(val, false);
                  }}
                  placeholder="https://maps.app.goo.gl/... أو https://www.google.com/maps/place/..."
                  className="flex-1 min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3.5 py-2 text-base sm:text-sm text-[#161514] font-mono dir-ltr text-left placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04]"
                />
                <button
                  type="button"
                  onClick={() => void handleExtractFromMapsUrl(mapsExtractUrl, true)}
                  disabled={resolvingMaps || !mapsExtractUrl.trim()}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F85B04] hover:bg-[#DA5004] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {resolvingMaps ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <WandIcon className="w-4 h-4" />
                  )}
                  <span>{resolvingMaps ? "جاري الاستخراج..." : "استخراج الإحداثيات"}</span>
                </button>
              </div>

              <p className="text-[11px] text-[#161514]/65 leading-relaxed">
                انسخ رابط المتجر مباشرة من تطبيق خرائط Google (حتى الروابط المختصرة <span dir="ltr" className="font-mono font-semibold">maps.app.goo.gl</span>) وسيتم ملء خط العرض وخط الطول تلقائياً.
              </p>

              {mapsFeedback && (
                <div
                  role="status"
                  className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 tabular-nums ${
                    mapsFeedback.type === "success"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : mapsFeedback.type === "info"
                      ? "bg-amber-50 border-amber-200 text-amber-900"
                      : "bg-red-50 border-red-200 text-red-900"
                  }`}
                >
                  {mapsFeedback.type === "success" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{mapsFeedback.text}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="merchant-latitude"
                  className="text-xs font-semibold text-[#161514] mb-1.5 block"
                >
                  خط العرض (Latitude)
                </label>
                <input
                  id="merchant-latitude"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={formData.latitude ?? ""}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    const parsed = val === "" ? null : parseFloat(val);
                    setFormData({
                      ...formData,
                      latitude:
                        parsed !== null && Number.isFinite(parsed)
                          ? parsed
                          : null,
                    });
                  }}
                  placeholder="33.5731"
                  className="w-full min-h-[44px] bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-[#161514] font-mono tabular-nums dir-ltr text-left focus:outline-none focus:border-[#F85B04] focus:bg-white"
                />
              </div>

              <div>
                <label
                  htmlFor="merchant-longitude"
                  className="text-xs font-semibold text-[#161514] mb-1.5 block"
                >
                  خط الطول (Longitude)
                </label>
                <input
                  id="merchant-longitude"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={formData.longitude ?? ""}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    const parsed = val === "" ? null : parseFloat(val);
                    setFormData({
                      ...formData,
                      longitude:
                        parsed !== null && Number.isFinite(parsed)
                          ? parsed
                          : null,
                    });
                  }}
                  placeholder="-7.5898"
                  className="w-full min-h-[44px] bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-[#161514] font-mono tabular-nums dir-ltr text-left focus:outline-none focus:border-[#F85B04] focus:bg-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="merchant-radar-message"
                  className="text-xs font-semibold text-[#161514] mb-1.5 block"
                >
                  نص إشعار الرادار عند اقتراب الزبون بـ 100 متر (Apple Wallet للآيفون)
                </label>
                <textarea
                  id="merchant-radar-message"
                  rows={2}
                  value={formData.radarMessage}
                  onChange={(e) =>
                    setFormData({ ...formData, radarMessage: e.target.value })
                  }
                  placeholder="راك دايز من حدانا! دوز مرحبا بيك..."
                  className="w-full bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-[#161514] focus:outline-none focus:border-[#F85B04] focus:bg-white"
                />
                <p className="text-[10px] text-[#161514]/65 mt-1">
                  ملاحظة: يظهر إشعار القرب 100 متر تلقائياً على شاشة قفل iPhone عبر Apple Wallet. Google Wallet على الأندرويد لا يدعم تنبيهات القرب الجغرافية.
                </p>
              </div>

              {/* Google Maps Review Link — Place ID First + Legacy Custom URL Toggle */}
              <div className="sm:col-span-2 p-4 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={
                        reviewLinkMode === "PLACE_ID"
                          ? "merchant-place-id"
                          : "merchant-custom-review-url"
                      }
                      className="text-xs font-bold text-[#161514]"
                    >
                      {reviewLinkMode === "PLACE_ID"
                        ? "معرف المتجر لتقييمات جوجل (Google Place ID)"
                        : "رابط تقييمات خرائط جوجل (رابط مخصص)"}
                    </label>

                    <a
                      href={GOOGLE_PLACE_ID_FINDER_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#161514]/15 text-[11px] font-bold text-[#DA5004] hover:bg-[#F85B04]/10 transition"
                    >
                      <Search className="w-3 h-3" />
                      <span>إيجاد Place ID</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (reviewLinkMode === "PLACE_ID") {
                        setReviewLinkMode("CUSTOM_URL");
                      } else {
                        const extracted = extractPlaceIdFromUrl(
                          formData.googleMapsUrl || ""
                        );
                        setPlaceIdInput(extracted);
                        setFormData((prev) => ({
                          ...prev,
                          googleMapsUrl: extracted
                            ? buildGoogleReviewUrl(extracted)
                            : "",
                        }));
                        setReviewLinkMode("PLACE_ID");
                      }
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white border border-[#161514]/15 text-[11px] font-semibold text-[#161514]/75 hover:text-[#161514] transition cursor-pointer"
                  >
                    {reviewLinkMode === "PLACE_ID"
                      ? "تبديل إلى رابط مخصص"
                      : "استخدام Place ID فقط"}
                  </button>
                </div>

                {reviewLinkMode === "PLACE_ID" ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row items-stretch gap-2">
                      <div
                        dir="ltr"
                        className="flex-1 flex items-center bg-white border border-[#161514]/15 rounded-xl overflow-hidden focus-within:border-[#F85B04]"
                      >
                        <span className="hidden md:inline-block px-3 py-2.5 bg-[#E5DFD7]/60 text-[11px] font-mono text-[#161514]/70 border-r border-[#161514]/10 select-all shrink-0">
                          {GOOGLE_REVIEW_URL_PREFIX}
                        </span>
                        <input
                          id="merchant-place-id"
                          type="text"
                          value={placeIdInput}
                          onChange={(e) => handlePlaceIdChange(e.target.value)}
                          placeholder="ChIJN1t_tDeuEmsRUsoyG83frY4"
                          className="w-full min-h-[44px] bg-white px-3.5 py-2 text-base sm:text-sm text-[#161514] font-mono text-left placeholder-[#161514]/40 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleResolveFromPlaceId()}
                        disabled={resolvingMaps || !placeIdInput.trim()}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-45 shrink-0"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#F85B04]" />
                        <span>جلب الإحداثيات منه</span>
                      </button>
                    </div>

                    {formData.googleMapsUrl ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-[#161514]/10">
                        <span
                          dir="ltr"
                          className="text-[11px] font-mono text-[#161514]/75 break-all flex-1"
                        >
                          {formData.googleMapsUrl}
                        </span>
                        {(() => {
                          const safeReviewUrl = sanitizeHttpUrl(formData.googleMapsUrl);
                          if (!safeReviewUrl) return null;
                          return (
                            <a
                              href={safeReviewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F85B04]/10 hover:bg-[#F85B04]/20 text-[#DA5004] text-[11px] font-bold shrink-0 transition"
                            >
                              <span>اختبار رابط التقييم</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          );
                        })()}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#161514]/65">
                        يكفي إدخال الـ <span dir="ltr" className="font-mono font-bold">placeid</span> فقط (أو لصق رابط التقييم كاملاً) وسيُركّب تلقائياً على:{" "}
                        <span dir="ltr" className="font-mono text-[#DA5004]">
                          {GOOGLE_REVIEW_URL_PREFIX}
                        </span>
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      id="merchant-custom-review-url"
                      type="url"
                      value={formData.googleMapsUrl || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, googleMapsUrl: e.target.value })
                      }
                      placeholder="https://maps.google.com/?cid=..."
                      className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-[#161514] font-mono dir-ltr text-left focus:outline-none focus:border-[#F85B04]"
                    />
                    {(() => {
                      const safeCustomReviewUrl = sanitizeHttpUrl(formData.googleMapsUrl);
                      if (!safeCustomReviewUrl) return null;
                      return (
                        <div className="flex justify-end">
                          <a
                            href={safeCustomReviewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#161514]/15 text-[#DA5004] text-[11px] font-bold"
                          >
                            <span>اختبار الرابط الحالي</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 6: Automation Flags */}
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-3">
            <h3 className="text-sm font-bold text-[#161514] pb-2 border-b border-[#161514]/10 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#DA5004]" />
              <span>6. محركات الأتمتة الذكية</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-center gap-3 p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 cursor-pointer hover:bg-[#E5DFD7] transition">
                <input
                  type="checkbox"
                  checked={formData.autoWinback}
                  onChange={(e) =>
                    setFormData({ ...formData, autoWinback: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#F85B04] rounded cursor-pointer"
                />
                <div>
                  <span className="text-xs font-bold text-[#161514] block">
                    استرجاع الغابرين (Win-back)
                  </span>
                  <span className="text-[10px] text-[#161514]/65">
                    إشعار تلقائي بعد 15 يوماً من عدم الزيارة
                  </span>
                </div>
              </label>

              <label
                className={`flex items-center gap-3 p-3 rounded-2xl border transition ${
                  formData.plan === "STARTER"
                    ? "bg-[#EFEAE4]/60 border-[#161514]/10 opacity-60 cursor-not-allowed"
                    : "bg-[#EFEAE4] border-[#161514]/10 cursor-pointer hover:bg-[#E5DFD7]"
                }`}
              >
                <input
                  type="checkbox"
                  disabled={formData.plan === "STARTER"}
                  checked={formData.plan === "STARTER" ? false : formData.autoReview}
                  onChange={(e) =>
                    setFormData({ ...formData, autoReview: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#F85B04] rounded cursor-pointer disabled:cursor-not-allowed"
                />
                <div>
                  <span className="text-xs font-bold text-[#161514] block">
                    مراجعات جوجل الآلية {formData.plan === "STARTER" ? "(مقفول في باقة 149 DH)" : ""}
                  </span>
                  <span className="text-[10px] text-[#161514]/65">
                    طلب تقييم Google Maps بعد الزيارة الثالثة
                  </span>
                </div>
              </label>

              <label
                className={`flex items-center gap-3 p-3 rounded-2xl border transition ${
                  formData.plan === "STARTER"
                    ? "bg-[#EFEAE4]/60 border-[#161514]/10 opacity-60 cursor-not-allowed"
                    : "bg-[#EFEAE4] border-[#161514]/10 cursor-pointer hover:bg-[#E5DFD7]"
                }`}
              >
                <input
                  type="checkbox"
                  disabled={formData.plan === "STARTER"}
                  checked={formData.plan === "STARTER" ? false : formData.autoRadar}
                  onChange={(e) =>
                    setFormData({ ...formData, autoRadar: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#F85B04] rounded cursor-pointer disabled:cursor-not-allowed"
                />
                <div>
                  <span className="text-xs font-bold text-[#161514] block">
                    رادار الجيوفنسينغ {formData.plan === "STARTER" ? "(مقفول في باقة 149 DH)" : ""}
                  </span>
                  <span className="text-[10px] text-[#161514]/65">
                    إشعار فوري عند المرور بجانب المحل
                  </span>
                </div>
              </label>

              <label
                className={`sm:col-span-2 flex items-center justify-between gap-3 p-3.5 rounded-2xl border cursor-pointer transition min-h-[44px] ${
                  formData.allowMultiStamps
                    ? "bg-emerald-50 border-[#008069]/40 shadow-sm"
                    : "bg-[#EFEAE4] border-[#161514]/10 hover:bg-[#E5DFD7]"
                }`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={formData.allowMultiStamps}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        allowMultiStamps: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-[#F85B04] rounded cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold text-[#161514] block">
                      صلاحية التحكم في عدد الأختام (+ / -)
                    </span>
                    <span className="text-[10px] text-[#161514]/65">
                      عند التفعيل تظهر أزرار + و - في نافذة الأختام لإضافة أكثر من ختم دفعة واحدة أو خصم ختم لتصحيح خطأ، مع قفل الإضافة لمدة 30 دقيقة.
                    </span>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                    formData.allowMultiStamps
                      ? "bg-[#F85B04] text-white"
                      : "bg-white text-[#161514]/65 border border-[#161514]/15"
                  }`}
                >
                  {formData.allowMultiStamps ? "مفعّل" : "معطّل"}
                </span>
              </label>

              {/* Self-Stamp Cashier QR Mode Selector */}
              <div className="sm:col-span-2 p-4 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-3 mt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-[#161514] block">
                      طريقة إضافة الطوابع للزبائن
                    </span>
                    <span className="text-[11px] text-[#161514]/65">
                      اختر بين مسح الكاشير لبطاقة الزبون، أو وضع QR ختم ثابت عند الكاشير يمسحه الزبون + كود اليوم.
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      setFormData({ ...formData, stampMethod: "MERCHANT_SCAN" })
                    }
                    className={`min-h-[52px] p-3.5 rounded-2xl border text-start transition flex items-start gap-2.5 cursor-pointer ${
                      formData.stampMethod === "MERCHANT_SCAN"
                        ? "bg-white border-[#F85B04] ring-1 ring-[#F85B04] shadow-sm"
                        : "bg-white/70 border-[#161514]/10 hover:bg-white"
                    }`}
                  >
                    <QrCode className="w-4 h-4 text-[#DA5004] shrink-0 mt-0.5" />
                    <div>
                      <span className="text-xs font-bold text-[#161514] block">
                        الكاشير يمسح بطاقة الزبون (الافتراضي)
                      </span>
                      <span className="text-[10px] text-[#161514]/65 block mt-0.5">
                        الطريقة القياسية عبر لوحة التاجر (أختام + كاش باك).
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setFormData({ ...formData, stampMethod: "CUSTOMER_QR" })
                    }
                    className={`min-h-[52px] p-3.5 rounded-2xl border text-start transition flex items-start gap-2.5 cursor-pointer ${
                      formData.stampMethod === "CUSTOMER_QR"
                        ? "bg-white border-[#F85B04] ring-1 ring-[#F85B04] shadow-sm"
                        : "bg-white/70 border-[#161514]/10 hover:bg-white"
                    }`}
                  >
                    <KeyRound className="w-4 h-4 text-[#DA5004] shrink-0 mt-0.5" />
                    <div>
                      <span className="text-xs font-bold text-[#161514] block">
                        الزبون يمسح QR الكاشير + كود اليوم
                      </span>
                      <span className="text-[10px] text-[#161514]/65 block mt-0.5">
                        QR موحّد واحد (للتسجيل + أخذ الطوابع) محمي بكود يومي (4 أرقام) + زر كاميرا في بطاقة الزبون.
                      </span>
                    </div>
                  </button>
                </div>

                {formData.stampMethod === "CUSTOMER_QR" && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label
                        htmlFor="self-stamp-cooldown"
                        className="text-xs font-semibold text-[#161514] mb-1 block"
                      >
                        مدة قفل التكرار لنفس الزبون (منع أخذ أكثر من ختم في نفس اليوم):
                      </label>
                      <select
                        id="self-stamp-cooldown"
                        value={formData.selfStampCooldownHours}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            selfStampCooldownHours: Number(e.target.value) || 12,
                          })
                        }
                        className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl px-3.5 py-2 text-base sm:text-sm font-semibold text-[#161514] focus:outline-none focus:border-[#F85B04]"
                      >
                        <option value={4}>كل 4 ساعات</option>
                        <option value={6}>كل 6 ساعات</option>
                        <option value={12}>كل 12 ساعة (موصى به)</option>
                        <option value={24}>مرة واحدة كل 24 ساعة</option>
                      </select>
                    </div>

                    {isEdit && selfStampInfo ? (
                      <div className="p-4 rounded-2xl bg-white border border-[#F85B04]/30 flex flex-col sm:flex-row items-center gap-4">
                        <div className="w-24 h-24 rounded-xl bg-white border border-[#161514]/10 flex items-center justify-center p-1 shrink-0">
                          {selfStampQrPreview ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={selfStampQrPreview}
                              alt="Cashier Self-Stamp QR"
                              width={96}
                              height={96}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <QrCode className="w-8 h-8 text-[#F85B04]/40 animate-pulse" />
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-2 text-start w-full">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#161514]">
                              QR الكاونتر الموحّد (للتسجيل + أخذ الطوابع)
                            </span>
                            <span className="px-2.5 py-1 rounded-lg bg-[#161514] text-white text-xs font-mono font-extrabold tabular-nums">
                              كود اليوم: {selfStampInfo.todayDailyCode}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#161514]/65 block">
                            {selfStampInfo.moroccoDateLabel} • QR واحد يخدم للزوار الجدد والزبائن العائدين عبر كود اليوم أو كاميرا التطبيق.
                          </span>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => void handleDownloadSelfStampQr()}
                              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#F85B04] hover:bg-[#DA5004] text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>تحميل QR الموحّد (PNG)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopySelfStampUrl()}
                              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-xs font-semibold border border-[#161514]/10 inline-flex items-center gap-1.5 transition cursor-pointer"
                            >
                              {copiedSelfStampUrl ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 text-[#DA5004]" />
                              )}
                              <span>{copiedSelfStampUrl ? "تم النسخ!" : "نسخ الرابط"}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#DA5004] font-semibold bg-white px-3 py-2 rounded-xl border border-[#F85B04]/25">
                        بعد حفظ بيانات المتجر، سيتم توليد رابط ورمز QR الختم الثابت + كود اليوم تلقائياً في هذه الصفحة وفي لوحة التاجر.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 7: Pre-Generated QR Stand Assignment (Create Mode) or Linked Stands Read-Only (Edit Mode) */}
          {!isEdit ? (
            <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#161514]/10">
                <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-[#DA5004]" />
                  <span>7. كود الـ QR المولّد مسبقاً (اختياري)</span>
                </h3>
                <span className="px-2.5 py-1 rounded-full bg-[#EFEAE4] border border-[#161514]/10 text-[11px] font-bold text-[#161514] tabular-nums">
                  {availableStands.length} ستاند جاهز
                </span>
              </div>

              <p className="text-xs text-[#161514]/65 leading-relaxed">
                يمكنك ربط ستاند مطبوع مسبقاً بهذا المتجر الآن، أو ترك الوضع التلقائي ليتم إنشاء كود الـ QR المباشر للمتجر كما هو معتاد.
              </p>

              {/* Mode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setStandMode("AUTO");
                    setSelectedStandId("");
                    setStandBranchName("");
                  }}
                  className={`min-h-[52px] p-3.5 rounded-2xl border text-start transition flex items-start gap-3 ${
                    standMode === "AUTO"
                      ? "bg-[#F85B04]/10 border-[#F85B04] text-[#161514] ring-1 ring-[#F85B04] shadow-sm"
                      : "bg-[#EFEAE4] border-[#161514]/15 text-[#161514]/70 hover:bg-[#E5DFD7]"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      standMode === "AUTO"
                        ? "bg-[#F85B04] text-white"
                        : "bg-white text-[#161514]/65 border border-[#161514]/10"
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[#161514] block">
                      توليد QR جديد تلقائياً (الافتراضي)
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block mt-0.5">
                      يُنشئ رابط التسجيل المباشر (/join/slug) بدون ربط ستاند مسبق.
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setStandMode("PREGENERATED")}
                  className={`min-h-[52px] p-3.5 rounded-2xl border text-start transition flex items-start gap-3 ${
                    standMode === "PREGENERATED"
                      ? "bg-[#F85B04]/10 border-[#F85B04] text-[#161514] ring-1 ring-[#F85B04] shadow-sm"
                      : "bg-[#EFEAE4] border-[#161514]/15 text-[#161514]/70 hover:bg-[#E5DFD7]"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      standMode === "PREGENERATED"
                        ? "bg-[#F85B04] text-white"
                        : "bg-white text-[#161514]/65 border border-[#161514]/10"
                    }`}
                  >
                    <Link2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[#161514] block">
                      اختيار QR مولّد مسبقاً من المخزون
                    </span>
                    <span className="text-[11px] text-[#161514]/65 block mt-0.5 tabular-nums">
                      ربط فوري بأحد أكواد الستاند الجاهزة ({availableStands.length} متاح).
                    </span>
                  </div>
                </button>
              </div>

              {standMode === "PREGENERATED" && (
                <div className="p-4 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 space-y-4">
                  {availableStands.length === 0 ? (
                    <div className="text-center py-4 space-y-3">
                      <p className="text-xs font-semibold text-[#161514]">
                        لا توجد أكواد QR غير مربوطة متاحة حالياً في المخزون.
                      </p>
                      <p className="text-[11px] text-[#161514]/65">
                        يمكنك متابعة إنشاء المتجر بالـ QR التلقائي أو توليد دفعة ستاندات جديدة أولاً.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                        <Link
                          href="/admin/stands"
                          className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#F85B04] hover:bg-[#DA5004] text-white text-xs font-bold transition shadow-sm"
                        >
                          <QrCode className="w-4 h-4" />
                          <span>إدارة وتوليد ستاندات QR</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setStandMode("AUTO");
                            setSelectedStandId("");
                          }}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#161514]/15 text-[#161514] text-xs font-semibold hover:bg-[#E5DFD7] transition"
                        >
                          العودة للتوليد التلقائي
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label
                          htmlFor="stand-search-input"
                          className="text-xs font-semibold text-[#161514] mb-1.5 block"
                        >
                          ابحث بكود الستاند أو اسم الدفعة:
                        </label>
                        <div className="relative">
                          <Search className="w-4 h-4 text-[#161514]/45 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="stand-search-input"
                            type="text"
                            value={standSearchQuery}
                            onChange={(e) => setStandSearchQuery(e.target.value)}
                            placeholder="مثلاً: WLK-001 أو اسم الدفعة..."
                            className="w-full min-h-[44px] bg-white border border-[#161514]/15 rounded-xl ps-10 pe-3.5 py-2 text-base sm:text-sm text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] transition"
                          />
                        </div>
                      </div>

                      {filteredAvailableStands.length === 0 ? (
                        <p className="text-xs text-[#161514]/65 text-center py-3 bg-white rounded-xl border border-[#161514]/10">
                          لا توجد نتائج مطابقة للبحث &quot;{standSearchQuery}&quot;.
                        </p>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto p-1">
                          {filteredAvailableStands.map((stand) => {
                            const isPicked = selectedStandId === stand.id;
                            return (
                              <button
                                key={stand.id}
                                type="button"
                                onClick={() => setSelectedStandId(stand.id)}
                                className={`min-h-[52px] p-3 rounded-xl border text-start transition flex flex-col justify-between gap-1 ${
                                  isPicked
                                    ? "bg-white border-[#F85B04] ring-2 ring-[#F85B04] shadow-sm"
                                    : "bg-white/90 border-[#161514]/10 hover:border-[#F85B04]/50 hover:bg-white"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 w-full">
                                  <span
                                    dir="ltr"
                                    className={`text-xs font-mono font-extrabold tabular-nums ${
                                      isPicked ? "text-[#DA5004]" : "text-[#161514]"
                                    }`}
                                  >
                                    {stand.code}
                                  </span>
                                  {isPicked && (
                                    <CheckCircle2 className="w-4 h-4 text-[#F85B04] shrink-0" />
                                  )}
                                </div>
                                <span className="text-[10px] text-[#161514]/60 truncate w-full">
                                  {stand.batchLabel || "ستاند جاهز للربط"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {selectedStand ? (
                        <div className="p-4 rounded-2xl bg-white border border-[#F85B04]/35 flex flex-col sm:flex-row items-center gap-4">
                          {selectedStandQrUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={selectedStandQrUrl}
                              alt={`QR Code for ${selectedStand.code}`}
                              width={88}
                              height={88}
                              className="w-[88px] h-[88px] rounded-xl border border-[#161514]/10 shrink-0"
                            />
                          ) : (
                            <div className="w-[88px] h-[88px] rounded-xl bg-[#EFEAE4] border border-[#161514]/10 flex items-center justify-center shrink-0">
                              <QrCode className="w-7 h-7 text-[#DA5004]" />
                            </div>
                          )}

                          <div className="flex-1 w-full space-y-2.5 text-start">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-bold text-[#161514] block">
                                  الستاند المحدد:{" "}
                                  <span dir="ltr" className="font-mono text-[#DA5004] tabular-nums">
                                    {selectedStand.code}
                                  </span>
                                </span>
                                <span
                                  dir="ltr"
                                  className="text-[11px] font-mono text-[#161514]/60 break-all block mt-0.5"
                                >
                                  {getStandUrl(selectedStand.code)}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setStandMode("AUTO");
                                  setSelectedStandId("");
                                  setStandBranchName("");
                                }}
                                className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-[11px] font-semibold border border-[#161514]/10 transition"
                              >
                                إلغاء الاختيار (إنشاء QR جديد)
                              </button>
                            </div>

                            <div>
                              <label
                                htmlFor="stand-branch-input"
                                className="text-[11px] font-semibold text-[#161514] mb-1 block"
                              >
                                اسم الفرع أو نقطة الكاونتر (اختياري):
                              </label>
                              <input
                                id="stand-branch-input"
                                type="text"
                                maxLength={80}
                                value={standBranchName}
                                onChange={(e) => setStandBranchName(e.target.value)}
                                placeholder="مثلاً: الفرع الرئيسي - كاشير 1"
                                className="w-full min-h-[44px] bg-[#EFEAE4] border border-[#161514]/15 rounded-xl px-3.5 py-2 text-base sm:text-sm text-[#161514] placeholder-[#161514]/45 focus:outline-none focus:border-[#F85B04] focus:bg-white transition"
                              />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#DA5004] font-semibold">
                          اختر أحد الأكواد أعلاه لربطه بالمتجر، أو ارجع للوضع التلقائي إذا أردت إنشاء QR جديد فقط.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#161514]/10">
                <h3 className="text-sm font-bold text-[#161514] flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-[#DA5004]" />
                  <span>7. الستاندات المطبوعة المرتبطة بالمتجر</span>
                </h3>
                <Link
                  href="/admin/stands"
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] text-[#161514] text-xs font-semibold border border-[#161514]/10 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-[#DA5004]" />
                  <span>إدارة الستاندات</span>
                </Link>
              </div>

              {linkedStands.length === 0 ? (
                <p className="text-xs text-[#161514]/65">
                  لا يوجد ستاند مطبوع مربوط بهذا المتجر حالياً — يعتمد المتجر على رابط الـ QR المباشر (<span dir="ltr" className="font-mono">/join/{formData.slug}</span>).
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {linkedStands.map((stand) => (
                    <div
                      key={stand.id}
                      className="p-3 rounded-2xl bg-[#EFEAE4] border border-[#161514]/10 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span
                          dir="ltr"
                          className="text-xs font-mono font-extrabold text-[#DA5004] tabular-nums block"
                        >
                          {stand.code}
                        </span>
                        <span className="text-[11px] text-[#161514]/65 truncate block">
                          {stand.branchName || stand.batchLabel || "مرتبط بالمتجر"}
                        </span>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-white border border-[#161514]/10 text-[11px] font-mono font-bold text-[#161514] tabular-nums shrink-0">
                        {stand.scanCount} مسح
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Submit Button */}
          <div className="flex items-center gap-4 pt-4">
            {canManage ? (
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md shadow-[#F85B04]/25 transition-all hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50"
              >
                {loading ? (
                  <span>جاري الحفظ...</span>
                ) : (
                  <>
                    <Save className="w-5 h-5" />
                    <span>{isEdit ? "تحديث بيانات المحل" : "إنشاء وإطلاق المحل الآن"}</span>
                  </>
                )}
              </button>
            ) : (
              <div className="flex-1 py-3 px-4 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 text-xs font-semibold text-[#161514]/65 text-center">
                وضع العرض فقط — لا تملك صلاحية تعديل بيانات المتجر
              </div>
            )}

            <Link
              href="/admin"
              className="py-3.5 px-6 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514]/65 font-semibold text-sm transition"
            >
              إلغاء
            </Link>
          </div>
        </form>

        {/* Danger Zone — Delete Merchant (Edit Mode + merchants:delete permission Only) */}
        {isEdit && canDelete && initialData?.id && (
          <section
            aria-labelledby="danger-zone-heading"
            className="mt-6 bg-white p-6 rounded-3xl border border-rose-200 shadow-sm space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <h2
                  id="danger-zone-heading"
                  className="text-base font-bold text-rose-700"
                >
                  منطقة الخطر — حذف المتجر نهائياً
                </h2>
                <p className="text-xs text-[#161514]/65 leading-relaxed">
                  هذا الإجراء نهائي ولا يمكن التراجع عنه. يُرجى مراجعة تفاصيل الحذف قبل المتابعة:
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/80 space-y-1.5">
                <p className="font-bold text-rose-800">سيتم حذفه نهائياً:</p>
                <ul className="space-y-1 text-rose-900/85 list-disc list-inside leading-relaxed">
                  <li>جميع بيانات المتجر، الفروع، الفواتير، الحملات، الإشعارات، وسجل العمليات.</li>
                  <li>بطاقة ولاء هذا المتجر فقط من محافظ الزبائن.</li>
                </ul>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-1.5">
                <p className="font-bold text-emerald-800">سيتم الاحتفاظ به بأمان:</p>
                <ul className="space-y-1 text-emerald-900/85 list-disc list-inside leading-relaxed">
                  <li>حسابات الزبائن في تطبيق Walink وبطاقاتهم في المتاجر الأخرى.</li>
                  <li>الحوامل الذكية (QR Stands) تعود تلقائياً للمخزون المتاح.</li>
                </ul>
              </div>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteSlug("");
                  setDeleteError(null);
                  setIsDeleteModalOpen(true);
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>حذف المتجر نهائياً</span>
              </button>
            </div>
          </section>
        )}
        </div>

        {/* Left Column: Sticky Live iPhone Pass Preview & Stand Quick View (5 cols on lg) */}
        <div className="lg:col-span-5 sticky top-24 space-y-6">
          <div className="bg-white p-6 rounded-3xl border border-[#161514]/10 shadow-sm relative overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-[#161514]/10">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#DA5004]" />
                <h3 className="font-bold text-sm text-[#161514]">
                  معاينة مباشرة لشاشة الآيفون
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsStandModalOpen(true)}
                className="text-xs text-[#DA5004] hover:text-[#F85B04] font-semibold flex items-center gap-1 bg-[#F85B04]/10 px-2.5 py-1 rounded-xl border border-[#F85B04]/25 shadow-sm"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>معاينة الستاند</span>
              </button>
            </div>

            {/* Loyalty Pass Type Toggle for Preview */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#EFEAE4] rounded-2xl mb-3 text-xs border border-[#161514]/10">
              <button
                type="button"
                onClick={() => setPreviewLoyaltyType("STAMPS")}
                className={`py-1.5 rounded-xl font-bold transition ${
                  previewLoyaltyType === "STAMPS"
                    ? "bg-[#F85B04] text-white shadow-sm"
                    : "text-[#161514]/65 hover:text-[#161514]"
                }`}
              >
                معاينة بطاقة الأختام
              </button>
              <button
                type="button"
                onClick={() => setPreviewLoyaltyType("CASHBACK")}
                className={`py-1.5 rounded-xl font-bold transition ${
                  previewLoyaltyType === "CASHBACK"
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "text-[#161514]/65 hover:text-[#161514]"
                }`}
              >
                معاينة بطاقة الكاش باك
              </button>
            </div>

            {/* Test Stamps Slider (Only for STAMPS preview) */}
            {previewLoyaltyType === "STAMPS" && (
              <div className="mb-4 p-3 bg-[#EFEAE4] rounded-2xl border border-[#161514]/10 flex items-center justify-between">
                <span className="text-[11px] text-[#161514]/65 font-semibold">
                  تجربة عدد الأختام في المعاينة:
                </span>
                <div className="flex items-center gap-1.5">
                  {Array.from({ length: formData.stampsRequired + 1 }).map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPreviewStamps(idx)}
                      className={`w-6 h-6 rounded-lg text-[10px] font-mono font-bold transition ${
                        previewStamps === idx
                          ? "bg-[#F85B04] text-white shadow-sm"
                          : "bg-white text-[#161514]/65 hover:bg-[#E5DFD7] border border-[#161514]/15"
                      }`}
                    >
                      {idx}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Realistic iPhone Mockup Frame */}
            <div className="relative mx-auto w-[310px] sm:w-[340px] bg-[#EFEAE4] rounded-[48px] p-4 border-[6px] border-slate-300 shadow-xl">
              {/* iPhone Dynamic Island */}
              <div className="w-24 h-5 bg-black rounded-full mx-auto mb-4 border border-black/10 flex items-center justify-end px-2">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-900 border border-slate-800"></span>
              </div>

              {/* Apple Wallet Header */}
              <div className="text-center mb-3">
                <span className="text-[10px] tracking-wider text-[#161514]/65 uppercase font-mono font-semibold">
                  Apple Wallet • بطاقة المتجر
                </span>
              </div>

              {/* The Live Pass Component */}
              <WalletPassPreview
                name={formData.name || "اسم المحل هنا"}
                niche={formData.niche}
                logoIcon={formData.logoIcon}
                primaryColor={formData.primaryColor}
                bgGradient={formData.bgGradient}
                loyaltyType={previewLoyaltyType}
                stamps={previewStamps}
                stampsRequired={formData.stampsRequired}
                rewardName={formData.rewardName || "المكافأة"}
                cashbackType={formData.cashbackType}
                cashbackRate={formData.cashbackRate}
                cashbackBalance={formData.welcomeCashback}
                minCashbackRedeem={formData.minCashbackRedeem}
                pointsConversionPoints={formData.pointsConversionPoints}
                pointsConversionAmount={formData.pointsConversionAmount}
                vipCashbackBonus={formData.vipCashbackBonus}
                currency={formData.currency}
                memberCode="4821"
                compact={true}
              />

              {/* iPhone Home Bar */}
              <div className="w-28 h-1 bg-slate-400 rounded-full mx-auto mt-6"></div>
            </div>

            <p className="text-center text-[11px] text-[#161514]/65 mt-4">
              تتحدث المعاينة تلقائياً فور كتابة أي معلومة في النموذج.
            </p>
          </div>
        </div>
      </div>

      {/* Stand Preview Modal */}
      <StandPreviewModal
        isOpen={isStandModalOpen}
        onClose={() => setIsStandModalOpen(false)}
        merchant={{
          name: formData.name || "اسم المحل",
          slug: formData.slug || "merchant",
          niche: formData.niche,
          rewardName: formData.rewardName,
          stampsRequired: formData.stampsRequired,
          primaryColor: formData.primaryColor,
        }}
      />

      {/* Delete Merchant Confirmation Modal */}
      {isEdit && canDelete && initialData?.id && isDeleteModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-merchant-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="إغلاق نافذة التأكيد"
            disabled={isDeleting}
            onClick={() => {
              if (!isDeleting) setIsDeleteModalOpen(false);
            }}
            className="fixed inset-0 bg-black/65 backdrop-blur-sm cursor-default"
          />

          <div className="relative z-10 w-full max-w-md bg-white rounded-3xl border border-rose-200 shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-merchant-modal-title"
                    className="text-base font-bold text-[#161514]"
                  >
                    تأكيد حذف المتجر نهائياً
                  </h3>
                  <p className="text-xs text-[#161514]/65 truncate">
                    {initialData.name || formData.name}
                  </p>
                </div>
              </div>

              <button
                type="button"
                aria-label="إغلاق"
                disabled={isDeleting}
                onClick={() => {
                  if (!isDeleting) setIsDeleteModalOpen(false);
                }}
                className="min-h-[44px] min-w-[44px] -mt-1 -me-1 rounded-xl flex items-center justify-center text-[#161514]/65 hover:text-[#161514] hover:bg-[#EFEAE4] transition disabled:opacity-40 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 leading-relaxed space-y-1">
              <p className="font-bold">
                سيتم حذف جميع بيانات هذا المتجر وإزالة بطاقته من محافظ جميع الزبائن فوراً.
              </p>
              <p className="text-rose-800">
                حسابات الزبائن في التطبيق وبطاقاتهم في المتاجر الأخرى لن تتأثر.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="delete-merchant-slug-confirm"
                className="block text-xs font-semibold text-[#161514]"
              >
                للتأكيد، اكتب معرّف المتجر (slug):{" "}
                <code
                  dir="ltr"
                  className="px-1.5 py-0.5 rounded-md bg-[#EFEAE4] border border-[#161514]/15 font-mono font-bold text-rose-700"
                >
                  {expectedDeleteSlug}
                </code>
              </label>
              <input
                id="delete-merchant-slug-confirm"
                type="text"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                disabled={isDeleting}
                value={confirmDeleteSlug}
                onChange={(e) => setConfirmDeleteSlug(e.target.value)}
                placeholder={expectedDeleteSlug}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:border-rose-500 focus:bg-white focus:outline-none text-base font-mono text-[#161514] disabled:opacity-60"
              />
            </div>

            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-700 text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                disabled={!isDeleteSlugMatched || isDeleting}
                onClick={handleDeleteMerchant}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحذف النهائي...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>تأكيد الحذف النهائي</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setIsDeleteModalOpen(false)}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514] font-semibold text-xs transition disabled:opacity-50 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

