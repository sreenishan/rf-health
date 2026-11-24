"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/**
 * The password field with a show/hide toggle. The input is an ordinary
 * `password` input posting with the form, so signing in works the same with or
 * without JavaScript; the toggle only switches the input's type. The toggle is
 * a real button (type="button", never submits) with a 44 px target and an
 * accessible name that says what it will do. The name avoids the word
 * "password" so the field stays the only control labelled Password.
 */
export function PasswordInput({ id, className }: { id: string; className: string }) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <input id={id} name="password" type={shown ? "text" : "password"} required autoComplete="current-password" placeholder="Password" className={className} />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? "Hide typed text" : "Show typed text"}
        title={shown ? "Hide" : "Show"}
        aria-pressed={shown}
        aria-controls={id}
        className="login-focus absolute inset-y-0 right-[4px] my-auto flex h-[44px] w-[44px] items-center justify-center rounded-[10px] text-login-ink-3 hover:text-login-ink"
      >
        {shown ? <Eye size={18} strokeWidth={1.8} aria-hidden /> : <EyeOff size={18} strokeWidth={1.8} aria-hidden />}
      </button>
    </>
  );
}
