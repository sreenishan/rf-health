"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Keeps an unsigned clinical note alive across the navigations that raising an
 * order causes, and across a signature the server refuses.
 *
 * The consultation screen deliberately uses three sibling forms (§5.5: fill the
 * note, raise two lab orders and a prescription, then sign). Adding an order is
 * a server action that ends in `redirect` back to the same screen, and
 * `<TemplateForm>` is uncontrolled — so without this, a consultant who types the
 * note first and then raises a lab order watches the note vanish. That is the
 * exact order the demo walkthrough follows, so it would fail live on stage. The
 * same happens when signing is refused (a required specialty field left
 * empty): the screen comes back with the message and the note as typed.
 *
 * Render it inside the note's `<form>`: it keeps that form's `f_*` fields only,
 * so a second note form on the same screen (the discharge summary beside a
 * round note) is never mixed in. Values are mirrored into sessionStorage on
 * every keystroke and restored on mount, with a line saying so.
 *
 * A draft is only ever its author's, and only for a while: callers put the
 * signed-in user's id in `draftKey`; a draft older than `DRAFT_TTL_MS` is
 * dropped instead of restored; every draft in the tab is cleared on sign-out
 * and on switching user (`clearNoteDrafts`); and a draft is dropped once its
 * note is saved, either by a `version` that changes with the save (the
 * screen's note count) or by `<NoteDraftSpent>` on the screen that shows the
 * saved note.
 */

/** Every draft is stored under this prefix, so all of them can be found and cleared. */
const DRAFT_PREFIX = "rfhms-note-draft:";
/** Keys written before drafts were per user; dropped on sight. */
const LEGACY_DRAFT = /^(note|round)-draft-/;
/** About one shift: a draft older than this is not put back. */
export const DRAFT_TTL_MS = 8 * 60 * 60 * 1000;

type StoredDraft = { savedAt: number; version: string; values: Record<string, string> };

function readDraft(storageKey: string): StoredDraft | null {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw) return null;
  const d = JSON.parse(raw) as Partial<StoredDraft>;
  if (typeof d.savedAt !== "number" || typeof d.version !== "string" || !d.values || typeof d.values !== "object") {
    return null;
  }
  return d as StoredDraft;
}

/** Drop every draft that is past its time or unreadable, and any legacy key. */
function sweepDrafts(now: number) {
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const key = sessionStorage.key(i);
    if (!key) continue;
    if (LEGACY_DRAFT.test(key)) {
      sessionStorage.removeItem(key);
    } else if (key.startsWith(DRAFT_PREFIX)) {
      let keep = false;
      try {
        const d = readDraft(key);
        keep = !!d && now - d.savedAt < DRAFT_TTL_MS;
      } catch {
        keep = false;
      }
      if (!keep) sessionStorage.removeItem(key);
    }
  }
}

/** Remove every note draft kept in this tab. Called on sign-out and on switching user. */
export function clearNoteDrafts() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith(DRAFT_PREFIX) || LEGACY_DRAFT.test(key))) sessionStorage.removeItem(key);
    }
  } catch {
    /* storage disabled: nothing was kept */
  }
}

const timeOf = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });

export function NoteDraftKeeper({ draftKey, version = "" }: { draftKey: string; version?: string | number }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const storageKey = `${DRAFT_PREFIX}${draftKey}`;
  const ver = String(version);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    type Ctl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const fields = () => Array.from(form.querySelectorAll<Ctl>('[name^="f_"]'));

    try {
      sweepDrafts(Date.now());
      const saved = readDraft(storageKey);
      if (saved && saved.version !== ver) {
        // Written before the note it belonged to was saved: spent.
        sessionStorage.removeItem(storageKey);
      } else if (saved) {
        let restored = false;
        for (const el of fields()) {
          const v = saved.values[el.name];
          // Only restore a real answer, so a blank draft cannot wipe a value.
          if (typeof v === "string" && v !== "") {
            el.value = v;
            restored = true;
          }
        }
        if (restored) setRestoredAt(saved.savedAt);
      }
    } catch {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* storage disabled */
      }
    }

    const save = () => {
      const values: Record<string, string> = {};
      for (const el of fields()) values[el.name] = el.value;
      const draft: StoredDraft = { savedAt: Date.now(), version: ver, values };
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(draft));
      } catch {
        /* storage full or disabled — the note simply falls back to old behaviour */
      }
    };

    form.addEventListener("input", save);
    form.addEventListener("change", save);
    return () => {
      form.removeEventListener("input", save);
      form.removeEventListener("change", save);
    };
  }, [storageKey, ver]);

  return (
    <>
      <span ref={anchor} hidden />
      {restoredAt !== null && (
        <p role="status" className="border-b border-line bg-surface-2 px-3.5 py-2 text-[12px] leading-[16px] text-ink-2">
          Your unsaved draft from {timeOf(restoredAt)} has been put back. Check it before you save.
        </p>
      )}
    </>
  );
}

/**
 * Drops a note's draft once the note is saved. Render it where the saved note
 * is shown in place of its form (a signed consultation, a completed discharge).
 */
export function NoteDraftSpent({ draftKey }: { draftKey: string }) {
  useEffect(() => {
    try {
      sessionStorage.removeItem(`${DRAFT_PREFIX}${draftKey}`);
    } catch {
      /* storage disabled */
    }
  }, [draftKey]);
  return null;
}
