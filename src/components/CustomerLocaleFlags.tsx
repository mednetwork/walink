"use client";

import React from "react";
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
            className={`inline-flex items-center justify-center gap-1.5 font-extrabold transition touch-manipulation cursor-pointer ${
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
