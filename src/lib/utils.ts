import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** 09 Aug 2026 */
export function fmtDate(d: Date | null | undefined): string {
  if (!d) return "–";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** 09 Aug 2026, 4:35 pm */
export function fmtDateTime(d: Date | null | undefined): string {
  if (!d) return "–";
  return `${fmtDate(d)}, ${fmtTime(d)}`;
}

/** 4:35 pm */
export function fmtTime(d: Date | null | undefined): string {
  if (!d) return "–";
  return d
    .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

export const SEX_LABEL: Record<string, string> = { M: "Male", F: "Female", O: "Other" };

/** "42 / M" — the compact age-sex pair used across every patient header. */
export function ageSex(age: number, sex: string): string {
  return `${age} / ${sex}`;
}
