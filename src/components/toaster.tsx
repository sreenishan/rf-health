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
 * A toast that stays leaves only through its own Dismiss button: nothing that
 * happens afterwards (a later success, more toasts) takes it away. The same
 * message sent again replaces it rather than stacking, and only the toasts
 * that leave by themselves are capped (the oldest goes first).
 */
const TONE: Record<FlashTone, { icon: typeof Info; className: string; iconClass: string; stays: boolean }> = {
  success: { icon: CheckCircle2, className: "border-ok-border bg-white", iconClass: "text-ok", stays: false },
  info: { icon: Info, className: "border-info-border bg-white", iconClass: "text-info", stays: false },
  warning: { icon: AlertTriangle, className: "border-warn-border bg-warn-soft", iconClass: "text-warn", stays: true },
  error: { icon: XCircle, className: "border-critical-border bg-critical-soft", iconClass: "text-critical", stays: true },
};

const stays = (t: Flash) => (TONE[t.tone] ?? TONE.success).stays;

/** At most this many toasts that leave by themselves are shown at once. */
const PASSING_MAX = 3;

/**
 * Shows the flash message a server action left behind, once. Compact, bottom
 * right on desktop and full width at the bottom on phones. While a sticky
 * action bar (`data-sticky-action-bar`, the consultation's Sign bar) is on the
 * page, the stack rises clear of it at every width (globals.css).
 *
 * Errors are announced assertively: each is inserted as its own role="alert".
 * Successes, notes and warnings are announced politely through one live region
 * (role="status") that is always mounted, so a toast inserted into it is read
 * out; they carry no role of their own, and the two are siblings, never nested.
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
      const kept = t.filter((x) => x.message !== flash.message);
      // Room for the new one: drop the oldest passing toasts past the cap.
      let drop = Math.max(0, kept.filter((x) => !stays(x)).length - (PASSING_MAX - 1));
      return [...kept.filter((x) => stays(x) || drop-- <= 0), flash];
    });
  }, [flash]);

  const dismiss = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));
  const errors = toasts.filter((t) => t.tone === "error");
  const polite = toasts.filter((t) => t.tone !== "error");

  return (
    <div
      data-toast-stack
      className="no-print pointer-events-none fixed inset-x-[16px] bottom-[88px] z-[60] flex flex-col items-stretch sm:inset-x-auto sm:right-[24px] sm:bottom-[24px] sm:w-[380px]"
    >
      <div className="flex flex-col items-stretch gap-[8px]">
        {errors.map((t) => (
          <Toast key={t.id} toast={t} role="alert" onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
      {/* Always mounted, so a toast inserted later is announced; spaced from
          the errors above only while it holds a toast. */}
      <div role="status" data-toast-region className="flex flex-col items-stretch gap-[8px] [&:not(:empty)]:mt-[8px]">
        {polite.map((t) => (
          <Toast key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </div>
  );
}

/**
 * One toast. Its timer lives here, keyed by the toast, so the next navigation
 * (a new or no flash) never cancels it; a toast that stays has none.
 */
function Toast({ toast: t, role, onDismiss }: { toast: Flash; role?: "alert"; onDismiss: () => void }) {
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
      role={role}
      data-toast={t.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      className={cn(
        // Every toast takes the pointer, so a click on it never presses a
        // control hidden beneath it; it leaves only through its Dismiss button.
        "toast-in pointer-events-auto flex items-start gap-[10px] rounded-[10px] border border-l-[3px] py-[12px] pl-[14px] pr-[8px] shadow-[var(--shadow-pop)]",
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
        className="group/x -m-[4px] shrink-0 rounded-[8px] p-[4px] text-ink-3"
      >
        <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] transition-colors duration-150 group-hover/x:bg-white/70 group-hover/x:text-ink">
          <X size={15} strokeWidth={2} aria-hidden />
        </span>
      </button>
    </div>
  );
}
