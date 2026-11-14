/**
 * Where a request came from, as the Audit Log shows it (privacy, 14 Nov 2026).
 * The security_event row keeps the address and the browser exactly as the
 * platform reported them; screens show only enough to tell requests apart:
 *
 *   maskIp          IPv4 with its last part hidden (203.0.113.x); IPv6 with its
 *                   first three groups kept (2001:db8:85a3::x); an IPv4 address
 *                   written in IPv6 form (::ffff:203.0.113.7) as IPv4.
 *   browserSummary  "Chrome on Windows", never the full user agent.
 *
 * Pure: no server imports, so the rules are unit tested
 * (tests/phase0-rules.spec.ts).
 */

/** What is shown for an address that is neither IPv4 nor IPv6. */
export const ADDRESS_NOT_SHOWN = "Address not shown";

function ipv4Parts(value: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

/** An IPv6 address as its eight groups (lower case, no leading zeros), or null. */
function ipv6Groups(value: string): string[] | null {
  if (!/^[0-9a-f:.]+$/i.test(value) || value.split("::").length > 2) return null;
  const [head, tail] = value.includes("::") ? value.split("::") : [value, null];
  const split = (s: string) => (s ? s.split(":") : []);
  let left = split(head);
  let right = tail === null ? [] : split(tail);
  // A trailing dotted IPv4 counts as two groups.
  const ends = tail === null ? left : right;
  const last = ends[ends.length - 1];
  if (last && last.includes(".")) {
    const v4 = ipv4Parts(last);
    if (!v4) return null;
    const groups = [((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16)];
    if (tail === null) left = [...left.slice(0, -1), ...groups];
    else right = [...right.slice(0, -1), ...groups];
  }
  if ([...left, ...right].some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  const missing = 8 - left.length - right.length;
  if (tail === null ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array<string>(tail === null ? 0 : missing).fill("0"), ...right];
  return groups.map((g) => parseInt(g, 16).toString(16));
}

/**
 * The address with the part that identifies a household hidden: IPv4's last
 * octet (203.0.113.x), IPv6 after its first three groups (2001:db8:85a3::x).
 * Null stays null (nothing was reported).
 */
export function maskIp(ip: string | null | undefined): string | null {
  const value = ip?.trim();
  if (!value) return null;
  const v4 = ipv4Parts(value);
  if (v4) return `${v4[0]}.${v4[1]}.${v4[2]}.x`;
  const v6 = ipv6Groups(value);
  if (!v6) return ADDRESS_NOT_SHOWN;
  // ::ffff:a.b.c.d is an IPv4 client seen through an IPv6 socket.
  if (v6.slice(0, 5).every((g) => g === "0") && v6[5] === "ffff") {
    const hi = parseInt(v6[6], 16);
    return `${hi >> 8}.${hi & 255}.${parseInt(v6[7], 16) >> 8}.x`;
  }
  return `${v6.slice(0, 3).join(":")}::x`;
}

const BROWSERS: [RegExp, string][] = [
  [/vercel-cron/i, "Vercel Cron"],
  [/HeadlessChrome/i, "Headless Chrome"],
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/CriOS\/|Chrome\/|Chromium\//, "Chrome"],
  [/Version\/[\d.]+.*Safari\//, "Safari"],
  [/^curl\//i, "curl"],
  [/node|undici|axios|python-requests|Go-http-client|Wget/i, "Script"],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows NT|Windows/, "Windows"],
  [/Android/, "Android"],
  [/iPad/, "iPadOS"],
  [/iPhone|iPod|iOS/, "iOS"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

/**
 * The browser and system a user agent names, in a few words ("Chrome on
 * Windows", "Safari on iOS", "Firefox"); "Unknown browser" when it names
 * neither. Null stays null (nothing was reported).
 */
export function browserSummary(userAgent: string | null | undefined): string | null {
  const ua = userAgent?.trim();
  if (!ua) return null;
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? null;
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null;
  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return `A browser on ${system}`;
  return "Unknown browser";
}
