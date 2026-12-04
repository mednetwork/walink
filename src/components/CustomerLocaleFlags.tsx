"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Locale } from "@/lib/i18n/translations";

interface FlagIconProps {
  className?: string;
}

export function MoroccoFlagSvg({ className = "w-5 h-3.5 rounded-[2px] shrink-0" }: FlagIconProps) {
  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden="true"
      className={className}
    >
      <rect width="24" height="16" fill="#C1272D" />
      <path
        d="M12 4.1l1.15 3.53h3.71l-3 2.18 1.15 3.53L12 11.16l-3.01 2.18 1.15-3.53-3-2.18h3.71L12 4.1z"
        fill="none"
        stroke="#006233"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FranceFlagSvg({ className = "w-5 h-3.5 rounded-[2px] shrink-0" }: FlagIconProps) {
  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden="true"
      className={className}
    >
      <rect width="8" height="16" x="0" y="0" fill="#0055A4" />
      <rect width="8" height="16" x="8" y="0" fill="#FFFFFF" />
      <rect width="8" height="16" x="16" y="0" fill="#EF4135" />
    </svg>
  );
}

export function SpainFlagSvg({ className = "w-5 h-3.5 rounded-[2px] shrink-0" }: FlagIconProps) {
  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden="true"
      className={className}
    >
      <rect width="24" height="4" x="0" y="0" fill="#AA151B" />
      <rect width="24" height="8" x="0" y="4" fill="#F1BF00" />
      <rect width="24" height="4" x="0" y="12" fill="#AA151B" />
      <rect width="2.4" height="3.2" x="5.4" y="6.4" rx="0.5" fill="#AA151B" />
      <rect width="1.2" height="1.6" x="6" y="7" fill="#F1BF00" />
    </svg>
  );
}

const LOCALE_OPTIONS: ReadonlyArray<{
  code: Locale;
  shortLabel: string;
  fullLabel: string;
  ariaLabel: string;
  Flag: React.ComponentType<FlagIconProps>;
}> = [
  {
    code: "ar",
    shortLabel: "AR",
    fullLabel: "العربية",
    ariaLabel: "العربية (المغرب)",
    Flag: MoroccoFlagSvg,
  },
  {
    code: "fr",
    shortLabel: "FR",
    fullLabel: "Français",
    ariaLabel: "Français (France)",
    Flag: FranceFlagSvg,
  },
  {
    code: "es",
    shortLabel: "ES",
    fullLabel: "Español",
    ariaLabel: "Español (España)",
    Flag: SpainFlagSvg,
  },
];

interface CustomerLocaleFlagBarProps {
  locale: Locale;
  onChange: (nextLocale: Locale) => void;
  compact?: boolean;
  variant?: "pill" | "bar";
  className?: string;
}

export function CustomerLocaleFlagBar({
  locale,
  onChange,
  compact = false,
  variant = "pill",
  className = "",
}: CustomerLocaleFlagBarProps) {
  const isBar = variant === "bar";

  return (
    <div
      role="group"
      aria-label="Language selector"
      className={
        isBar
          ? `grid grid-cols-3 w-full items-center gap-1.5 rounded-2xl bg-white border border-[#161514]/12 p-1 shadow-sm ${className}`
          : `inline-flex items-center gap-1 rounded-full bg-white border border-[#161514]/12 p-1 shadow-sm ${className}`
      }
    >
      {LOCALE_OPTIONS.map(({ code, shortLabel, fullLabel, ariaLabel, Flag }) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            onClick={() => onChange(code)}
            aria-label={ariaLabel}
            aria-pressed={active}
            className={`inline-flex items-center justify-center gap-1.5 font-extrabold transition-colors touch-manipulation cursor-pointer ${
              isBar
                ? "w-full min-h-[42px] px-2 rounded-xl text-[11px]"
                : compact
                  ? "min-h-[34px] px-2.5 rounded-full text-[11px]"
                  : "min-h-[40px] px-3 rounded-full text-xs"
            } ${
              active
                ? "bg-[#161514] text-white shadow-sm"
                : "text-[#161514]/75 hover:bg-[#EFEAE4]/80 hover:text-[#161514]"
            }`}
          >
            <Flag className="w-[18px] h-[12px] rounded-[2px] ring-1 ring-black/10 shrink-0" />
            <span className="truncate">{isBar ? fullLabel : shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

interface CustomerLocaleTriggerButtonProps {
  locale: Locale;
  isOpen: boolean;
  onToggle: () => void;
  controlsId: string;
}

export function CustomerLocaleTriggerButton({
  locale,
  isOpen,
  onToggle,
  controlsId,
}: CustomerLocaleTriggerButtonProps) {
  const activeOption =
    LOCALE_OPTIONS.find((item) => item.code === locale) ?? LOCALE_OPTIONS[0];
  const toggleAriaLabel =
    locale === "fr"
      ? `Changer de langue (${activeOption.fullLabel})`
      : locale === "es"
        ? `Cambiar idioma (${activeOption.fullLabel})`
        : `تغيير اللغة (${activeOption.fullLabel})`;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      aria-controls={controlsId}
      aria-label={toggleAriaLabel}
      className={`min-h-[44px] min-w-[44px] px-2.5 rounded-full border inline-flex items-center justify-center gap-1.5 font-extrabold shadow-sm transition-colors active:scale-95 cursor-pointer shrink-0 touch-manipulation ${
        isOpen
          ? "bg-[#161514] text-white border-[#161514]"
          : "bg-white hover:bg-[#FAF7F2] text-[#161514] border-[#161514]/12"
      }`}
    >
      <activeOption.Flag className="w-[18px] h-[12px] rounded-[2px] ring-1 ring-black/10 shrink-0" />
      <span className="text-[11px] leading-none">{activeOption.shortLabel}</span>
      <ChevronDown
        className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
          isOpen ? "rotate-180" : ""
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

interface CustomerLocaleHeaderShellProps {
  locale: Locale;
  onChange: (nextLocale: Locale) => void;
  leading: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}

/**
 * Unified top header row pairing a compact expandable language button
 * with trailing header controls (e.g. Notifications Bell) and an animated 3-language bar.
 */
export function CustomerLocaleHeaderShell({
  locale,
  onChange,
  leading,
  trailing,
  className = "",
}: CustomerLocaleHeaderShellProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const barId = useId();

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        containerRef.current &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className={className}>
      <div className="flex items-center justify-between gap-2 pb-0.5">
        <div className="min-w-0 flex-1">{leading}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          <CustomerLocaleTriggerButton
            locale={locale}
            isOpen={isOpen}
            onToggle={() => setIsOpen((prev) => !prev)}
            controlsId={barId}
          />
          {trailing}
        </div>
      </div>

      {isOpen && (
        <div
          id={barId}
          className="pt-2 animate-in fade-in slide-in-from-top-1 duration-150"
        >
          <CustomerLocaleFlagBar
            locale={locale}
            onChange={(nextLocale) => {
              onChange(nextLocale);
              setIsOpen(false);
            }}
            variant="bar"
          />
        </div>
      )}
    </div>
  );
}
