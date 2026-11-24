/**
 * The dashboards' clock (owner request, 24 Nov 2026): the time and date as
 * the hospital reads them (India Standard Time), worked out by hand from the
 * instant rather than through Intl or toLocale*, so the server's render and
 * the browser's first render print the same characters whatever ICU either
 * ships (no hydration mismatch), and a browser set to another zone still
 * shows the hospital's time. India keeps no daylight saving: UTC+05:30 all
 * year. Pure: no database, no React.
 */

const IST_OFFSET_MS = 330 * 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (n: number) => String(n).padStart(2, "0");

/** The instant's wall clock in IST, read off UTC getters. */
function ist(d: Date): Date {
  return new Date(d.getTime() + IST_OFFSET_MS);
}

/** "3:07:04 pm", or "3:07 pm" without seconds: the app's fmtTime, to the second. */
export function clockTime(d: Date, seconds = true): string {
  const t = ist(d);
  const h24 = t.getUTCHours();
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const s = seconds ? `:${two(t.getUTCSeconds())}` : "";
  return `${h}:${two(t.getUTCMinutes())}${s} ${h24 < 12 ? "am" : "pm"}`;
}

/** "Tuesday, 24 Nov 2026": the weekday, then the app's date format (fmtDate). */
export function clockDate(d: Date): string {
  const t = ist(d);
  return `${WEEKDAYS[t.getUTCDay()]}, ${two(t.getUTCDate())} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
}

/** The IST calendar day as yyyy-mm-dd, for a <time dateTime>. */
export function clockDayKey(d: Date): string {
  const t = ist(d);
  return `${t.getUTCFullYear()}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`;
}
