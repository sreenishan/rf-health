/**
 * Small time formats the dashboard prints. Plain functions, no React, so the
 * insights module (also read by the header alerts API) can use them too.
 */

/** How long something has been waiting: "35 min", "6 h", "11 days". */
export function age(now: Date, then: Date): string {
  const m = Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

/** When something happened, relative to now: "5m ago", "3h ago", "2d ago". */
export function ago(now: Date, then: Date): string {
  const m = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

/** A clock hour as people say it: "9 am", "12 pm", "1 pm", "12 am". */
export function hourLabel(h: number): string {
  const hh = ((h % 24) + 24) % 24;
  if (hh === 0) return "12 am";
  if (hh < 12) return `${hh} am`;
  return hh === 12 ? "12 pm" : `${hh - 12} pm`;
}
