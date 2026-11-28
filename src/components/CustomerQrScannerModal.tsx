"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import jsQR from "jsqr";
import {
  Camera,
  X,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ImagePlus,
  KeyRound,
  RefreshCw,
  QrCode,
  Gift,
} from "lucide-react";
import { Locale } from "@/lib/i18n/translations";
import { parseWalinkQrValue } from "@/lib/qr-parse";
import { soundEngine } from "@/lib/sound";

interface BarcodeDetectorResult {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect: (source: CanvasImageSource) => Promise<BarcodeDetectorResult[]>;
}

type BarcodeDetectorConstructor = new (options?: {
  formats: string[];
}) => BarcodeDetectorInstance;

interface WindowWithBarcodeDetector extends Window {
  BarcodeDetector?: BarcodeDetectorConstructor;
}

export interface SelfStampSuccessPayload {
  isRewardUnlocked: boolean;
  isFirstActivation: boolean;
  message: string;
  customer: {
    id: string;
    name: string;
    passSerial: string;
    stamps: number;
    stampsRequired: number;
    totalVisits: number;
    isVip: boolean;
    isActivated: boolean;
    lastVisitAt: string;
  };
  transaction: {
    id: string;
    type: string;
    stampsDelta: number;
    billAmount: number | null;
    cashbackDelta: number | null;
    note: string | null;
    createdAt: string;
  };
}

interface CustomerQrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  locale: Locale;
  merchant: {
    name: string;
    slug: string;
    stampsRequired: number;
    rewardName: string;
  };
  customer: {
    name: string;
    passSerial: string;
    loyaltyType?: "STAMPS" | "CASHBACK";
    stamps: number;
  };
  onStampSuccess: (payload: SelfStampSuccessPayload) => void;
}

type ModalPhase = "SCANNING" | "ENTER_CODE" | "RESULT";

export default function CustomerQrScannerModal({
  isOpen,
  onClose,
  locale,
  merchant,
  customer,
  onStampSuccess,
}: CustomerQrScannerModalProps) {
  const isRTL = locale === "ar";
  const isCashback = customer.loyaltyType === "CASHBACK";

  const [phase, setPhase] = useState<ModalPhase>("SCANNING");
  const [cameraState, setCameraState] = useState<
    "idle" | "requesting" | "active" | "permission_denied" | "error"
  >("idle");
  const [cameraErrorMessage, setCameraErrorMessage] = useState<string | null>(
    null
  );
  const [scannedQrValue, setScannedQrValue] = useState<string>("");
  const [manualFallback, setManualFallback] = useState<boolean>(false);
  const [dailyCode, setDailyCode] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    kind: "STAMPED" | "WARNING" | "ERROR";
    message: string;
    stamps?: number;
    stampsRequired?: number;
    isRewardUnlocked?: boolean;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanLockRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((track) => track.stop());
      } catch (err) {
        console.warn("Could not stop customer scanner stream tracks:", err);
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraState("idle");
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    setPhase("SCANNING");
    setScannedQrValue("");
    setManualFallback(false);
    setDailyCode("");
    setScanError(null);
    setOutcome(null);
    scanLockRef.current = false;
    onClose();
  }, [stopCamera, onClose]);

  const processDecodedQr = useCallback(
    (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;

      const parsed = parseWalinkQrValue(trimmed);
      const wrongStoreText =
        locale === "fr"
          ? `Ce QR ne correspond pas à ${merchant.name}. Scannez le QR du comptoir.`
          : locale === "es"
            ? `Este QR no pertenece a ${merchant.name}. Escanea el QR de caja.`
            : `هذا الـ QR لا يخص متجر ${merchant.name}. يرجى مسح QR الكاونتر الصحيح للمتجر.`;

      if (
        parsed.kind === "UNKNOWN" ||
        ((parsed.kind === "JOIN" || parsed.kind === "STAMP") &&
          parsed.slug.toLowerCase() !== merchant.slug.toLowerCase())
      ) {
        soundEngine.playAlert();
        setScanError(wrongStoreText);
        setTimeout(() => {
          scanLockRef.current = false;
        }, 1600);
        return;
      }

      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate([40, 60, 40]);
      }
      soundEngine.playStampChime();
      stopCamera();
      setScanError(null);
      setScannedQrValue(trimmed);
      setManualFallback(false);
      setDailyCode("");
      setPhase("ENTER_CODE");
    },
    [locale, merchant.name, merchant.slug, stopCamera]
  );

  const scanFrame = useCallback(() => {
    if (scanLockRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (
      !video ||
      !canvas ||
      video.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA
    ) {
      return;
    }

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw <= 0 || vh <= 0) return;

    const minDim = Math.min(vw, vh);
    const cropSize = Math.floor(minDim * 0.8);
    const sx = (vw - cropSize) / 2;
    const sy = (vh - cropSize) / 2;

    const targetSize = 400;
    canvas.width = targetSize;
    canvas.height = targetSize;

    ctx.drawImage(
      video,
      sx,
      sy,
      cropSize,
      cropSize,
      0,
      0,
      targetSize,
      targetSize
    );
    const imageData = ctx.getImageData(0, 0, targetSize, targetSize);

    const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: "attemptBoth",
    });

    if (decoded && decoded.data && decoded.data.trim()) {
      scanLockRef.current = true;
      processDecodedQr(decoded.data);
      return;
    }

    const win =
      typeof window !== "undefined"
        ? (window as WindowWithBarcodeDetector)
        : null;
    if (win?.BarcodeDetector) {
      try {
        const detector = new win.BarcodeDetector({ formats: ["qr_code"] });
        detector
          .detect(canvas)
          .then((barcodes) => {
            if (
              barcodes &&
              barcodes.length > 0 &&
              barcodes[0].rawValue &&
              !scanLockRef.current
            ) {
              scanLockRef.current = true;
              processDecodedQr(barcodes[0].rawValue);
            }
          })
          .catch(() => {});
      } catch {
        // jsQR handles frame decoding when BarcodeDetector is unavailable
      }
    }
  }, [processDecodedQr]);

  // 3-Tier Progressive getUserMedia Waterfall (Phase 42 Multi-Lens iPhone Safe)
  const startCamera = useCallback(async () => {
    if (typeof window === "undefined") return;
    stopCamera();
    setCameraState("requesting");
    setCameraErrorMessage(null);
    setScanError(null);
    scanLockRef.current = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState("error");
      setCameraErrorMessage(
        locale === "fr"
          ? "Caméra non prise en charge ou connexion sécurisée (HTTPS) requise."
          : locale === "es"
            ? "Cámara no soportada o se requiere HTTPS."
            : "الكاميرا غير مدعومة في هذا المتصفح، يمكنك استخدام زر التصوير أو إدخال الكود مباشرة."
      );
      return;
    }

    let activeStream: MediaStream | null = null;

    // Tier 1: ideal environment
    try {
      activeStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
    } catch {
      // Tier 2: plain environment (Safari / multi-lens iPhones)
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "environment" },
        });
      } catch {
        // Tier 3: universal video fallback
        try {
          activeStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: true,
          });
        } catch (err3: unknown) {
          const errObj = err3 as { name?: string; message?: string } | null;
          const errName = errObj?.name || "";
          const rawMsg =
            typeof err3 === "string"
              ? err3
              : errObj?.message || String(err3);

          if (
            errName === "NotAllowedError" ||
            errName === "PermissionDeniedError" ||
            rawMsg.toLowerCase().includes("denied") ||
            rawMsg.toLowerCase().includes("not allowed")
          ) {
            setCameraState("permission_denied");
          } else {
            setCameraState("error");
          }
          setCameraErrorMessage(errName ? `${errName}: ${rawMsg}` : rawMsg);
          return;
        }
      }
    }

    if (!activeStream) {
      setCameraState("error");
      setCameraErrorMessage("تعذر استلام بث الكاميرا");
      return;
    }

    streamRef.current = activeStream;
    const video = videoRef.current;
    if (video) {
      video.srcObject = activeStream;
      video.setAttribute("playsinline", "true");
      video.setAttribute("webkit-playsinline", "true");
      video.muted = true;
      try {
        await video.play();
      } catch (playErr) {
        console.warn("Customer scanner video play warning:", playErr);
      }
    }

    setCameraState("active");
    scanTimerRef.current = setInterval(() => {
      scanFrame();
    }, 100);
  }, [locale, scanFrame, stopCamera]);

  useEffect(() => {
    if (isOpen && !isCashback && phase === "SCANNING") {
      void startCamera();
    } else if (!isOpen) {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [isOpen, isCashback, phase, startCamera, stopCamera]);

  const handlePhotoCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.floor(img.width * scale));
        const h = Math.max(1, Math.floor(img.height * scale));
        const offscreen = document.createElement("canvas");
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, w, h, {
          inversionAttempts: "attemptBoth",
        });
        if (code && code.data && code.data.trim()) {
          processDecodedQr(code.data);
        } else {
          soundEngine.playAlert();
          setScanError(
            locale === "fr"
              ? "Aucun code QR détecté sur la photo. Réessayez ou saisissez le code manuellement."
              : locale === "es"
                ? "No se detectó ningún QR en la foto. Intenta de nuevo o ingresa el código manualmente."
                : "لم يتم العثور على QR واضح في الصورة. حاول مجدداً أو أدخل كود اليوم يدوياً."
          );
        }
      };
      if (typeof reader.result === "string") {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setScanError(null);

    const cleanCode = dailyCode.replace(/\D/g, "").slice(0, 4);
    if (!/^\d{4}$/.test(cleanCode)) {
      setScanError(
        locale === "fr"
          ? "Veuillez saisir le code du jour à 4 chiffres."
          : locale === "es"
            ? "Introduce el código del día de 4 dígitos."
            : "يرجى إدخال كود اليوم المكون من 4 أرقام صحيحة."
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/pass/${encodeURIComponent(customer.passSerial)}/self-stamp`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            qrValue: manualFallback ? undefined : scannedQrValue,
            manualFallback,
            code: cleanCode,
            lang: locale,
          }),
        }
      );

      const data = (await res.json()) as Partial<SelfStampSuccessPayload> & {
        success?: boolean;
        errorCode?: string;
        error?: string;
        message?: string;
      };

      if (res.ok && data.success && data.customer && data.transaction) {
        if (data.isRewardUnlocked) {
          soundEngine.playRewardChime();
        } else {
          soundEngine.playStampChime();
        }

        const successPayload: SelfStampSuccessPayload = {
          isRewardUnlocked: Boolean(data.isRewardUnlocked),
          isFirstActivation: Boolean(data.isFirstActivation),
          message: data.message || "تمت إضافة الطابع بنجاح!",
          customer: data.customer,
          transaction: data.transaction,
        };

        onStampSuccess(successPayload);
        setOutcome({
          kind: "STAMPED",
          message: successPayload.message,
          stamps: successPayload.customer.stamps,
          stampsRequired: successPayload.customer.stampsRequired,
          isRewardUnlocked: successPayload.isRewardUnlocked,
        });
        setPhase("RESULT");
        return;
      }

      if (data.errorCode === "WRONG_STORE_QR") {
        soundEngine.playAlert();
        setOutcome({
          kind: "ERROR",
          message:
            data.error ||
            data.message ||
            "هذا الـ QR لا يخص هذا المتجر.",
        });
        setPhase("RESULT");
        return;
      }

      if (
        data.errorCode === "COOLDOWN_ACTIVE" ||
        data.errorCode === "REWARD_ALREADY_READY" ||
        data.errorCode === "CASHBACK_REQUIRES_CASHIER"
      ) {
        soundEngine.playAlert();
        setOutcome({
          kind: "WARNING",
          message: data.message || data.error || "يرجى مراجعة الكاشير.",
          stamps: data.customer?.stamps,
          stampsRequired: data.customer?.stampsRequired,
        });
        setPhase("RESULT");
        return;
      }

      soundEngine.playAlert();
      setScanError(
        data.error ||
          data.message ||
          (locale === "fr"
            ? "Code du jour incorrect."
            : locale === "es"
              ? "Código del día incorrecto."
              : "كود اليوم غير صحيح، يرجى التأكد من الكاشير.")
      );
    } catch {
      soundEngine.playAlert();
      setScanError(
        locale === "fr"
          ? "Erreur de connexion au serveur."
          : locale === "es"
            ? "Error de conexión con el servidor."
            : "تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        dir={isRTL ? "rtl" : "ltr"}
        role="dialog"
        aria-modal="true"
        aria-label={
          locale === "fr"
            ? "Scanner le QR du magasin"
            : locale === "es"
              ? "Escanear QR de la tienda"
              : "مسح QR المتجر لأخذ طابع"
        }
        className="w-full max-w-[430px] bg-white border border-[#161514]/10 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden text-[#161514] max-h-[92vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#161514]/10 bg-[#EFEAE4]/50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F85B04] text-white flex items-center justify-center shadow-sm">
              <Camera className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-bold text-sm text-[#161514]">
                {locale === "fr"
                  ? "Scanner QR & Valider"
                  : locale === "es"
                    ? "Escanear QR y Sellar"
                    : "مسح QR الكاشير"}
              </h2>
              <p className="text-[11px] text-[#161514]/65">{merchant.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={
              locale === "fr"
                ? "Fermer"
                : locale === "es"
                  ? "Cerrar"
                  : "إغلاق"
            }
            className="min-h-[44px] min-w-[44px] rounded-xl hover:bg-[#EFEAE4] text-[#161514]/70 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isCashback ? (
            <div className="p-5 rounded-2xl bg-[#FFFBEB] border border-[#FCD34D] text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-white text-[#D97706] mx-auto flex items-center justify-center shadow-sm">
                <Gift className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-[#92400E] leading-relaxed">
                {locale === "fr"
                  ? "Votre carte est en mode Cashback : présentez le QR de votre carte au caissier pour calculer votre montant."
                  : locale === "es"
                    ? "Tu tarjeta es de tipo Cashback: muestra el QR de tu tarjeta en caja para calcular tu saldo."
                    : "بطاقتك تعمل بنظام الكاش باك — اعرض رمز QR الموجود في بطاقتك على الكاشير لإدخال مبلغ الفاتورة."}
              </p>
              <button
                type="button"
                onClick={handleClose}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#161514] text-white text-xs font-bold cursor-pointer"
              >
                {locale === "fr"
                  ? "Afficher ma carte"
                  : locale === "es"
                    ? "Ver mi tarjeta"
                    : "عرض بطاقتي"}
              </button>
            </div>
          ) : phase === "SCANNING" ? (
            <div className="space-y-4">
              {scanError && (
                <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{scanError}</span>
                </div>
              )}

              {/* Camera Viewport (video ALWAYS mounted for iOS WebClips stability) */}
              <div className="relative aspect-square w-full max-w-[320px] mx-auto rounded-3xl overflow-hidden bg-[#161514] border-2 border-[#161514]/15 shadow-inner">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <canvas ref={canvasRef} className="hidden" />

                {/* Viewfinder Overlay when Active */}
                {cameraState === "active" && (
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-52 h-52 relative">
                      <span className="absolute top-0 start-0 w-7 h-7 border-t-4 border-s-4 border-[#F85B04] rounded-tl-xl" />
                      <span className="absolute top-0 end-0 w-7 h-7 border-t-4 border-e-4 border-[#F85B04] rounded-tr-xl" />
                      <span className="absolute bottom-0 start-0 w-7 h-7 border-b-4 border-s-4 border-[#F85B04] rounded-bl-xl" />
                      <span className="absolute bottom-0 end-0 w-7 h-7 border-b-4 border-e-4 border-[#F85B04] rounded-br-xl" />
                    </div>
                  </div>
                )}

                {cameraState === "requesting" && (
                  <div className="absolute inset-0 bg-[#161514]/80 flex flex-col items-center justify-center gap-2 text-white p-4 text-center">
                    <div className="w-7 h-7 border-2 border-[#F85B04] border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs font-medium">
                      {locale === "fr"
                        ? "Activation de la caméra..."
                        : locale === "es"
                          ? "Activando cámara..."
                          : "جاري تشغيل الكاميرا..."}
                    </span>
                  </div>
                )}

                {(cameraState === "permission_denied" ||
                  cameraState === "error") && (
                  <div className="absolute inset-0 bg-[#EFEAE4] text-[#161514] flex flex-col items-center justify-center p-5 text-center space-y-3">
                    <AlertCircle className="w-8 h-8 text-[#F85B04]" />
                    <p className="text-xs font-bold leading-relaxed">
                      {cameraState === "permission_denied"
                        ? locale === "fr"
                          ? "Accès à la caméra refusé. Utilisez les boutons ci-dessous."
                          : locale === "es"
                            ? "Permiso de cámara denegado. Usa los botones debajo."
                            : "تم رفض صلاحية الكاميرا. يمكنك التقاط صورة أو إدخال الكود مباشرة بالأسفل."
                        : cameraErrorMessage ||
                          "تعذر تشغيل البث المباشر للكاميرا."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-[#161514]/15 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {locale === "fr"
                          ? "Réessayer"
                          : locale === "es"
                            ? "Reintentar"
                            : "إعادة المحاولة"}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <p className="text-center text-xs text-[#161514]/70 font-medium">
                {locale === "fr"
                  ? `Pointez la caméra vers le QR du comptoir ${merchant.name}`
                  : locale === "es"
                    ? `Apunta la cámara al QR del mostrador de ${merchant.name}`
                    : `وجّه الكاميرا نحو QR الكاونتر الخاص بـ ${merchant.name}`}
              </p>

              {/* Native Camera Snapshot & Manual Fallback Actions */}
              <div className="grid grid-cols-1 gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoCapture}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/10 text-xs font-bold text-[#161514] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4 text-[#DA5004]" />
                  <span>
                    {locale === "fr"
                      ? "Prendre une photo du QR"
                      : locale === "es"
                        ? "Tomar foto del QR"
                        : "📷 التقاط صورة للـ QR بالكاميرا"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setScanError(null);
                    setManualFallback(true);
                    setScannedQrValue("");
                    setDailyCode("");
                    setPhase("ENTER_CODE");
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white hover:bg-[#EFEAE4]/60 border border-[#161514]/15 text-xs font-bold text-[#DA5004] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>
                    {locale === "fr"
                      ? "Saisir le code du jour directement"
                      : locale === "es"
                        ? "Ingresar el código del día directamente"
                        : "⌨️ إدخال كود اليوم مباشرة بدون كاميرا"}
                  </span>
                </button>
              </div>
            </div>
          ) : phase === "ENTER_CODE" ? (
            <form onSubmit={handleSubmitCode} className="space-y-4">
              {scanError && (
                <div className="p-3 rounded-2xl bg-[#FEE2E2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{scanError}</span>
                </div>
              )}

              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs text-emerald-900 font-bold">
                <QrCode className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>
                  {manualFallback
                    ? locale === "fr"
                      ? `Mode saisie directe (${merchant.name})`
                      : locale === "es"
                        ? `Ingreso directo (${merchant.name})`
                        : `أدخل كود اليوم من الكاشير (${merchant.name})`
                    : locale === "fr"
                      ? `QR ${merchant.name} vérifié ✓`
                      : locale === "es"
                        ? `QR de ${merchant.name} verificado ✓`
                        : `تم التحقق من QR ${merchant.name} بنجاح ✓`}
                </span>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pass-scanner-daily-code"
                  className="text-xs font-bold text-[#161514] block"
                >
                  {locale === "fr"
                    ? "Code du jour (4 chiffres demandé au caissier)"
                    : locale === "es"
                      ? "Código del día (4 dígitos en caja)"
                      : "أدخل كود اليوم المكون من 4 أرقام:"}
                </label>
                <input
                  id="pass-scanner-daily-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={4}
                  autoFocus
                  required
                  value={dailyCode}
                  onChange={(e) =>
                    setDailyCode(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  placeholder="••••"
                  className="w-full text-center tracking-[0.55em] text-2xl font-mono py-3.5 rounded-2xl bg-white border-2 border-[#161514]/15 focus:border-[#F85B04] focus:outline-none focus:ring-2 focus:ring-[#F85B04]/20 transition font-extrabold tabular-nums"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setScanError(null);
                    setManualFallback(false);
                    setPhase("SCANNING");
                  }}
                  className="min-h-[48px] px-4 py-3 rounded-xl bg-[#EFEAE4] border border-[#161514]/10 text-xs font-bold text-[#161514] cursor-pointer"
                >
                  {locale === "fr"
                    ? "Scanner"
                    : locale === "es"
                      ? "Escanear"
                      : "الكاميرا"}
                </button>
                <button
                  type="submit"
                  disabled={submitting || dailyCode.length !== 4}
                  className="flex-1 min-h-[48px] py-3 px-5 rounded-full bg-gradient-to-r from-[#F9742A] to-[#F85B04] text-white text-sm font-bold shadow-md shadow-[#F85B04]/25 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? (
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {locale === "fr"
                          ? "Valider mon tampon"
                          : locale === "es"
                            ? "Confirmar mi sello"
                            : "تأكيد وأخذ الطابع"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              {outcome && (
                <div
                  className={`p-5 rounded-2xl border text-center space-y-2.5 ${
                    outcome.kind === "STAMPED"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : outcome.kind === "WARNING"
                        ? "bg-amber-50 border-amber-200 text-amber-900"
                        : "bg-red-50 border-red-200 text-red-900"
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-white mx-auto flex items-center justify-center shadow-sm">
                    {outcome.kind === "STAMPED" ? (
                      <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                    ) : (
                      <AlertCircle
                        className={`w-6 h-6 ${
                          outcome.kind === "WARNING"
                            ? "text-amber-600"
                            : "text-red-600"
                        }`}
                      />
                    )}
                  </div>
                  <p className="text-sm font-bold leading-relaxed">
                    {outcome.message}
                  </p>
                  {typeof outcome.stamps === "number" &&
                    typeof outcome.stampsRequired === "number" && (
                      <p className="font-mono font-extrabold text-base text-[#161514] tabular-nums">
                        {outcome.stamps} / {outcome.stampsRequired}
                      </p>
                    )}
                </div>
              )}

              <div className="flex items-center gap-2">
                {outcome?.kind === "ERROR" && (
                  <button
                    type="button"
                    onClick={() => {
                      setOutcome(null);
                      setScanError(null);
                      setManualFallback(false);
                      setPhase("SCANNING");
                    }}
                    className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-[#EFEAE4] border border-[#161514]/15 text-xs font-bold text-[#161514] cursor-pointer"
                  >
                    {locale === "fr"
                      ? "Rescanner"
                      : locale === "es"
                        ? "Volver a escanear"
                        : "إعادة المسح"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 min-h-[48px] py-3 px-5 rounded-full bg-[#161514] text-white text-xs font-bold cursor-pointer"
                >
                  {locale === "fr"
                    ? "Retour à ma carte"
                    : locale === "es"
                      ? "Volver a mi tarjeta"
                      : "العودة إلى بطاقتي"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
