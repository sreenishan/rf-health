"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { Flash, FlashTone } from "@/lib/flash";
import { cn } from "@/lib/utils";

const FLASH_COOKIE = "rf_flash";
const LIFETIME_MS = 5000;

/**
 * Errors and warnings stay until dismissed or until you leave the screen that
 * raised them (UI-10, owner decision of 20 Oct 2026): many refusals exist only
 * as a toast, and one that vanished while the user looked away left them
 * believing something was saved. They also carry a tinted ground, so they
 * never read as a confirmation. Successes and notes leave after five seconds,
 * paused while hovered or focused.
 *
 * A toast that stays leaves through its own Dismiss button (or Escape while
 * focus is inside it), or when the path changes away from the screen that
 * showed it (a new query string on the same path keeps it): nothing else that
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

/** A toast on screen. One that stays carries the path of the screen that showed it. */
type Shown = Flash & { screen?: string };

/** Set on <html> while a toast that stays is shown: the room the stack takes from the bottom of the window. */
const CLEAR_VAR = "--toast-stack-clear";

/** At most this many toasts that leave by themselves are shown at once. */
const PASSING_MAX = 3;

/**
 * Shows the flash message a server action left behind, once. Compact, bottom
 * right on desktop and full width at the bottom on phones. While a sticky
 * action bar (`data-sticky-action-bar`, the consultation's Sign bar) is on the
 * page, the stack rises clear of it at every width, and while a dialog is
 * open it sits beneath the dialog (globals.css).
 *
 * While a toast that stays is shown, the page gains room at its end for the
 * stack (`--toast-stack-clear`, globals.css), so the last control on a screen
 * can always be scrolled clear of it and focus scrolling keeps a focused
 * control above it.
 *
 * Errors are announced assertively: each is inserted as its own role="alert".
 * Successes, notes and warnings are announced politely through one live region
 * (role="status") that is always mounted, so a toast inserted into it is read
 * out; they carry no role of their own, and the two are siblings, never nested.
 *
 * Dismissing the toast that holds focus (its Dismiss button, or Escape inside
 * it) moves focus to the next toast's Dismiss button, or back to the page
 * (#main-content) when none is left, never to <body>.
 *
 * Leaving the screen removes the toasts that stay from it: when the path
 * changes, every one tagged with another path goes (and the page's room for
 * the stack with the last of them). A flash arrives in the same render as the
 * redirect that carried it, so a toast is tagged with the screen that shows
 * the refusal.
 */
export function Toaster({ flash }: { flash: Flash | null }) {
  const pathname = usePathname();
  const [toasts, setToasts] = useState<Shown[]>([]);
  const seen = useRef(new Set<string>());
  const stackRef = useRef<HTMLDivElement>(null);
  const anyStays = toasts.some(stays);

  // Measured from the stack's top, so every offset (24px, a phone's 88px, the
  // Sign bar's 96/168px) is covered. The stack's own size, the window's, and
  // the page's (the next screen may bring a Sign bar that lifts the stack).
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!anyStays || !stack) return;
    const root = document.documentElement;
    const measure = () => {
      const clear = Math.max(0, Math.ceil(window.innerHeight - stack.getBoundingClientRect().top));
      root.style.setProperty(CLEAR_VAR, `${clear}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stack);
    ro.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty(CLEAR_VAR);
    };
  }, [anyStays]);

  useEffect(() => {
    if (!flash || seen.current.has(flash.id)) return;
    seen.current.add(flash.id);
    // Secure when the page is (the server sets the cookie Secure by default).
    document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax${window.isSecureContext ? "; secure" : ""}`;
    // Tagged with the path it is shown on (after any redirect it came with).
    const shown: Shown = stays(flash) ? { ...flash, screen: pathname } : flash;
    setToasts((t) => {
      const kept = t.filter((x) => x.message !== flash.message);
      // Room for the new one: drop the oldest passing toasts past the cap.
      let drop = Math.max(0, kept.filter((x) => !stays(x)).length - (PASSING_MAX - 1));
      return [...kept.filter((x) => stays(x) || drop-- <= 0), shown];
    });
  }, [flash, pathname]);

  // Leaving the screen: the toasts that stay from another path are removed (a
  // new query string on the same path keeps them). Focus held in one of them
  // goes back to the page, never to <body>.
  useEffect(() => {
    const held = document.activeElement?.closest<HTMLElement>("[data-toast-screen]");
    const losesFocus = !!held && !!stackRef.current?.contains(held) && held.dataset.toastScreen !== pathname;
    setToasts((t) => {
      const left = t.filter((x) => !stays(x) || x.screen === pathname);
      return left.length === t.length ? t : left;
    });
    if (losesFocus) {
      requestAnimationFrame(() => document.getElementById("main-content")?.focus({ preventScroll: true }));
    }
  }, [pathname]);

  const dismiss = useCallback((id: string) => {
    // In the order they are shown (errors, then the rest).
    const shown = Array.from(stackRef.current?.querySelectorAll<HTMLElement>("[data-toast-id]") ?? []);
    const at = shown.findIndex((el) => el.dataset.toastId === id);
    const hadFocus = at >= 0 && shown[at].contains(document.activeElement);
    setToasts((t) => t.filter((x) => x.id !== id));
    if (!hadFocus) return;
    const nextId = (shown[at + 1] ?? shown[at - 1])?.dataset.toastId;
    requestAnimationFrame(() => {
      const next = nextId
        ? stackRef.current?.querySelector<HTMLElement>(`[data-toast-id="${CSS.escape(nextId)}"] [data-toast-dismiss]`)
        : null;
      (next ?? document.getElementById("main-content"))?.focus({ preventScroll: true });
    });
  }, []);
  const errors = toasts.filter((t) => t.tone === "error");
  const polite = toasts.filter((t) => t.tone !== "error");

  return (
    <div
      ref={stackRef}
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
function Toast({ toast: t, role, onDismiss }: { toast: Shown; role?: "alert"; onDismiss: () => void }) {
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
      data-toast-id={t.id}
      data-toast-screen={t.screen}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      // From the keyboard, Escape inside the toast dismisses it, as Dismiss does.
      onKeyDown={(e) => {
        if (e.key === "Escape") onDismiss();
      }}
      className={cn(
        // Every toast takes the pointer, so a click on it never presses a
        // control hidden beneath it, and a click on it anywhere but its
        // Dismiss button leaves it where it is.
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
        data-toast-dismiss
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
