"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { Flash, FlashTone } from "@/lib/flash";
import { cn } from "@/lib/utils";

const FLASH_COOKIE = "rf_flash";
const LIFETIME_MS = 5000;

const TONE: Record<FlashTone, { icon: typeof Info; className: string; iconClass: string }> = {
  success: { icon: CheckCircle2, className: "border-ok-border", iconClass: "text-ok" },
  info: { icon: Info, className: "border-info-border", iconClass: "text-info" },
  warning: { icon: AlertTriangle, className: "border-warn-border", iconClass: "text-warn" },
  error: { icon: XCircle, className: "border-critical-border", iconClass: "text-critical" },
};

/**
 * Shows the flash message a server action left behind, once. Compact, bottom
 * right on desktop and full width at the bottom on phones; dismisses itself
 * after five seconds or on the close button. Errors are announced assertively,
 * everything else politely.
 */
export function Toaster({ flash }: { flash: Flash | null }) {
  const [toasts, setToasts] = useState<Flash[]>([]);
  const seen = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (!flash || seen.current.has(flash.id)) return;
    seen.current.add(flash.id);
    // Secure when the page is (the server sets the cookie Secure by default).
    document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax${window.isSecureContext ? "; secure" : ""}`;
    setToasts((t) => [...t.slice(-2), flash]);
    // Not tied to this effect's cleanup: the next navigation re-renders with a
    // different (or no) flash, and that must not cancel this toast's timer.
    timers.current.set(
      flash.id,
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== flash.id)), LIFETIME_MS)
    );
  }, [flash]);

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  const dismiss = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));

  return (
    <div
      aria-live="polite"
      className="no-print pointer-events-none fixed inset-x-[16px] bottom-[16px] z-[60] flex flex-col items-stretch gap-[8px] sm:inset-x-auto sm:right-[24px] sm:bottom-[24px] sm:w-[380px]"
    >
      {toasts.map((t) => {
        const tone = TONE[t.tone] ?? TONE.success;
        const Icon = tone.icon;
        return (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={cn(
              "toast-in pointer-events-auto flex items-start gap-[10px] rounded-[10px] border border-l-[3px] bg-white py-[12px] pl-[14px] pr-[8px] shadow-[var(--shadow-pop)]",
              tone.className
            )}
          >
            <Icon size={18} strokeWidth={2} className={cn("mt-[1px] shrink-0", tone.iconClass)} aria-hidden />
            <p className="flex-1 text-[13.5px] leading-[20px] text-ink">{t.message}</p>
            {/* 28px tile, 36px hit area: the padding is cancelled by a negative
                margin so the toast's layout is unchanged. */}
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="group/x -m-[4px] shrink-0 rounded-[8px] p-[4px] text-ink-3"
            >
              <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] transition-colors duration-150 group-hover/x:bg-surface-2 group-hover/x:text-ink">
                <X size={15} strokeWidth={2} aria-hidden />
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
