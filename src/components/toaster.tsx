"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { Flash, FlashTone } from "@/lib/flash";
import { cn } from "@/lib/utils";

const FLASH_COOKIE = "rf_flash";
const LIFETIME_MS = 5000;

/**
 * Errors and warnings stay until dismissed (UI-10): many refusals exist only
 * as a toast, and one that vanished while the user looked away left them
 * believing something was saved. They also carry a tinted ground, so they
 * never read as a confirmation. Successes and notes leave after five seconds,
 * paused while hovered or focused.
 *
 * A toast that stays must not stand in the way of putting things right: the
 * page beneath it still takes clicks (only its dismiss button is its own), the
 * same message sent again replaces it rather than stacking, and an action that
 * then succeeds clears the errors and warnings it has overtaken.
 */
const TONE: Record<FlashTone, { icon: typeof Info; className: string; iconClass: string; stays: boolean }> = {
  success: { icon: CheckCircle2, className: "border-ok-border bg-white", iconClass: "text-ok", stays: false },
  info: { icon: Info, className: "border-info-border bg-white", iconClass: "text-info", stays: false },
  warning: { icon: AlertTriangle, className: "border-warn-border bg-warn-soft", iconClass: "text-warn", stays: true },
  error: { icon: XCircle, className: "border-critical-border bg-critical-soft", iconClass: "text-critical", stays: true },
};

/**
 * Shows the flash message a server action left behind, once. Compact, bottom
 * right on desktop and full width at the bottom on phones (raised clear of a
 * sticky action bar). Each toast carries its own role: errors are announced
 * assertively (alert), everything else politely (status).
 */
export function Toaster({ flash }: { flash: Flash | null }) {
  const [toasts, setToasts] = useState<Flash[]>([]);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (!flash || seen.current.has(flash.id)) return;
    seen.current.add(flash.id);
    // Secure when the page is (the server sets the cookie Secure by default).
    document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax${window.isSecureContext ? "; secure" : ""}`;
    setToasts((t) => {
      const kept = t.filter(
        (x) => x.message !== flash.message && !(flash.tone === "success" && (TONE[x.tone] ?? TONE.success).stays)
      );
      return [...kept.slice(-2), flash];
    });
  }, [flash]);

  const dismiss = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));

  return (
    <div className="no-print pointer-events-none fixed inset-x-[16px] bottom-[88px] z-[60] flex flex-col items-stretch gap-[8px] sm:inset-x-auto sm:right-[24px] sm:bottom-[24px] sm:w-[380px]">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
      ))}
    </div>
  );
}

/**
 * One toast. Its timer lives here, keyed by the toast, so the next navigation
 * (a new or no flash) never cancels it; a toast that stays has none.
 */
function Toast({ toast: t, onDismiss }: { toast: Flash; onDismiss: () => void }) {
  const tone = TONE[t.tone] ?? TONE.success;
  const Icon = tone.icon;
  const [paused, setPaused] = useState(false);
  const left = useRef(LIFETIME_MS);
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (tone.stays || paused) return;
    const started = Date.now();
    const timer = setTimeout(() => dismissRef.current(), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - started));
    };
  }, [tone.stays, paused]);

  return (
    <div
      role={t.tone === "error" ? "alert" : "status"}
      data-toast={t.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      className={cn(
        "toast-in flex items-start gap-[10px] rounded-[10px] border border-l-[3px] py-[12px] pl-[14px] pr-[8px] shadow-[var(--shadow-pop)]",
        // A toast that stays lets clicks through to the page beneath it (the
        // button it covers still works); a passing one takes the pointer, so
        // hovering it holds it.
        tone.stays ? "pointer-events-none" : "pointer-events-auto",
        tone.className
      )}
    >
      <Icon size={18} strokeWidth={2} className={cn("mt-[1px] shrink-0", tone.iconClass)} aria-hidden />
      <p className="flex-1 text-[13.5px] leading-[20px] text-ink">{t.message}</p>
      {/* 28px tile, 36px hit area: the padding is cancelled by a negative
          margin so the toast's layout is unchanged. */}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="group/x pointer-events-auto -m-[4px] shrink-0 rounded-[8px] p-[4px] text-ink-3"
      >
        <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] transition-colors duration-150 group-hover/x:bg-white/70 group-hover/x:text-ink">
          <X size={15} strokeWidth={2} aria-hidden />
        </span>
      </button>
    </div>
  );
}
