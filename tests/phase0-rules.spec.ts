import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { isPublicDemo, isProductionMarked, manualResetAllowed, resetAllowed } from "../src/lib/deployment";
import { bearerMatches } from "../src/lib/cron-auth";
import { ADDRESS_NOT_SHOWN, browserSummary, maskIp } from "../src/lib/request-display";
import {
  PUBLIC_DEMO_LOCKED_ACTIONS,
  SECURITY_ACTIONS,
  actionsIn,
  publicDemoRefusedEvent,
} from "../src/lib/security-events";
import { exactStockMatch } from "../src/lib/drug-identity";
import { isSiteAssetPath } from "../src/lib/asset-path";

/**
 * Phase 0, live-site safety (owner decision, 14 Nov 2026), as pure rules:
 * the public-demo flag and the reset it allows, the nightly route's bearer
 * check, the masked address and browser summary, the refusal event, the
 * schedule in vercel.json, and the seed's phones and prescriptions. No page,
 * no server, no database.
 */

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test.describe("the public-demo flag and Reset Demo", () => {
  test("HMS_PUBLIC_DEMO is on only for an explicit 1 or true", () => {
    expect(isPublicDemo({})).toBe(false);
    expect(isPublicDemo({ HMS_PUBLIC_DEMO: "0" })).toBe(false);
    expect(isPublicDemo({ HMS_PUBLIC_DEMO: "yes" })).toBe(false);
    expect(isPublicDemo({ HMS_PUBLIC_DEMO: "1" })).toBe(true);
    expect(isPublicDemo({ HMS_PUBLIC_DEMO: "true" })).toBe(true);
  });

  test("off production nothing changes: HMS_ALLOW_RESET alone decides, whatever HMS_PUBLIC_DEMO says", () => {
    for (const pub of [undefined, "0", "1"]) {
      expect(resetAllowed({ HMS_PUBLIC_DEMO: pub }), `public ${pub}`).toBe(false);
      expect(resetAllowed({ HMS_PUBLIC_DEMO: pub, HMS_ALLOW_RESET: "1" }), `public ${pub}`).toBe(true);
      expect(resetAllowed({ HMS_PUBLIC_DEMO: pub, HMS_ALLOW_RESET: "1", VERCEL: "1", VERCEL_ENV: "preview" })).toBe(true);
    }
  });

  test("on a production-marked deployment reset needs HMS_PUBLIC_DEMO and HMS_ALLOW_RESET together", () => {
    for (const prod of [{ HMS_ENV: "production" }, { VERCEL: "1", VERCEL_ENV: "production" }]) {
      expect(isProductionMarked(prod)).toBe(true);
      expect(resetAllowed(prod)).toBe(false);
      expect(resetAllowed({ ...prod, HMS_ALLOW_RESET: "1" }), "the reset flag alone").toBe(false);
      expect(resetAllowed({ ...prod, HMS_PUBLIC_DEMO: "1" }), "the public flag alone").toBe(false);
      expect(resetAllowed({ ...prod, HMS_PUBLIC_DEMO: "0", HMS_ALLOW_RESET: "1" })).toBe(false);
      expect(resetAllowed({ ...prod, HMS_PUBLIC_DEMO: "1", HMS_ALLOW_RESET: "1" }), "both").toBe(true);
    }
  });

  test("the Reset Demo button is never offered on the public demo: the schedule resets it", () => {
    expect(manualResetAllowed({ HMS_ALLOW_RESET: "1" })).toBe(true);
    expect(manualResetAllowed({ HMS_ALLOW_RESET: "1", HMS_PUBLIC_DEMO: "1" })).toBe(false);
    expect(manualResetAllowed({ HMS_ALLOW_RESET: "1", HMS_PUBLIC_DEMO: "1", HMS_ENV: "production" })).toBe(false);
    expect(manualResetAllowed({ HMS_ALLOW_RESET: "1", HMS_ENV: "production" })).toBe(false);
    expect(manualResetAllowed({})).toBe(false);
  });
});

test.describe("the nightly route's bearer", () => {
  const SECRET = "a-long-random-value-for-this-test-only-9f3c";

  test("only exactly `Bearer <CRON_SECRET>` matches", () => {
    expect(bearerMatches(`Bearer ${SECRET}`, SECRET)).toBe(true);
    for (const sent of [null, undefined, "", SECRET, `bearer ${SECRET}`, `Bearer  ${SECRET}`, `Bearer ${SECRET} `, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(0, -1)}`, "Bearer ", "Basic abc"]) {
      expect(bearerMatches(sent as string | null | undefined, SECRET), JSON.stringify(sent)).toBe(false);
    }
  });

  test("an unset or empty CRON_SECRET matches nothing, an empty bearer included", () => {
    for (const secret of [undefined, ""]) {
      for (const sent of [null, "", "Bearer ", "Bearer undefined", "Bearer"]) {
        expect(bearerMatches(sent, secret), `${JSON.stringify(secret)} / ${JSON.stringify(sent)}`).toBe(false);
      }
    }
  });

  test("the route compares in constant time and never logs the request", () => {
    const route = read("src/app/api/cron/reset-demo/route.ts");
    const auth = read("src/lib/cron-auth.ts");
    expect(auth).toContain("timingSafeEqual");
    expect(auth).not.toMatch(/===\s*`Bearer|==\s*secret|sent\s*===\s*/);
    expect(route).toContain("bearerMatches(request.headers.get(\"authorization\"), process.env.CRON_SECRET)");
    expect(route).toContain("resetAllowed()");
    expect(route).toContain("resetDemoData(");
    // Nothing logs a header, the secret or the request.
    for (const line of route.split("\n").filter((l) => /console\./.test(l))) {
      expect(line, "a log line").not.toMatch(/authorization|CRON_SECRET|headers|request\b/i);
    }
  });

  test("the button and the schedule share one reset", () => {
    expect(read("src/app/actions/reset.ts")).toContain("resetDemoData(");
    expect(read("src/app/actions/reset.ts")).not.toContain("reseed(");
    expect(read("src/app/api/cron/reset-demo/route.ts")).not.toContain("reseed(");
  });

  test("vercel.json schedules it at 20:30 UTC (02:00 IST)", () => {
    const config = JSON.parse(read("vercel.json")) as { crons?: { path: string; schedule: string }[] };
    expect(config.crons).toEqual([{ path: "/api/cron/reset-demo", schedule: "30 20 * * *" }]);
  });
});

test.describe("addresses and browsers, as screens show them", () => {
  test("IPv4 loses its last part", () => {
    expect(maskIp("203.0.113.57")).toBe("203.0.113.x");
    expect(maskIp(" 10.0.0.1 ")).toBe("10.0.0.x");
    expect(maskIp("127.0.0.1")).toBe("127.0.0.x");
  });

  test("IPv6 keeps its first three groups", () => {
    expect(maskIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe("2001:db8:85a3::x");
    expect(maskIp("2001:0DB8:0000:0000:0000:ff00:0042:8329")).toBe("2001:db8:0::x");
    expect(maskIp("2001:db8::1")).toBe("2001:db8:0::x");
    expect(maskIp("::1")).toBe("0:0:0::x");
    expect(maskIp("fe80::")).toBe("fe80:0:0::x");
  });

  test("an IPv4 client seen through IPv6 is shown as IPv4", () => {
    expect(maskIp("::ffff:203.0.113.57")).toBe("203.0.113.x");
    expect(maskIp("::ffff:cb00:7139")).toBe("203.0.113.x");
  });

  test("anything else is not shown, and nothing reported stays nothing", () => {
    for (const v of ["999.1.1.1", "1.2.3", "2001:db8:::1", "1:2:3:4:5:6:7:8:9", "abc", "1.2.3.4.5"]) expect(maskIp(v), v).toBe(ADDRESS_NOT_SHOWN);
    expect(maskIp(null)).toBeNull();
    expect(maskIp("")).toBeNull();
  });

  test("a user agent becomes the browser and the system in a few words", () => {
    const cases: [string, string][] = [
      ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", "Chrome on Windows"],
      ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0", "Edge on Windows"],
      ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", "Safari on macOS"],
      ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1", "Safari on iOS"],
      ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36", "Chrome on Android"],
      ["Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0", "Firefox on Linux"],
      ["Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36", "Samsung Internet on Android"],
      ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/141.0.0.0 Safari/537.36", "Headless Chrome on Windows"],
      ["vercel-cron/1.0", "Vercel Cron"],
      ["curl/8.4.0", "curl"],
      ["SomethingElse/1.0", "Unknown browser"],
    ];
    for (const [ua, want] of cases) expect(browserSummary(ua), ua).toBe(want);
    expect(browserSummary(null)).toBeNull();
    expect(browserSummary("  ")).toBeNull();
  });

  test("the Audit Log shows the masked forms, never the stored ones", () => {
    const audit = read("src/app/(app)/audit/page.tsx");
    expect(audit).toContain("maskIp(r.ip)");
    expect(audit).toContain("browserSummary(r.userAgent)");
    expect(audit).not.toMatch(/\{r\.ip \?\?|title=\{r\.userAgent\}|r\.userAgent\.slice/);
  });
});

test.describe("refusals on the public demo", () => {
  test("each locked action is recorded under its own category, with no form content", () => {
    expect(actionsIn("public_demo_refused")).toEqual(["access.public_demo_refused"]);
    expect(SECURITY_ACTIONS["access.public_demo_refused"].label).toBe("Refused on the public demo");
    expect(Object.keys(PUBLIC_DEMO_LOCKED_ACTIONS).sort()).toEqual(
      ["changePassword", "clearSignInLock", "resetDemo", "saveAiSettings", "saveHospitalProfile", "saveSecurity", "saveUser"]
    );
    const e = publicDemoRefusedEvent({ name: "Arjun Mehta", role: "admin" }, "saveUser", () => "Administrator");
    expect(e).toEqual({
      action: "access.public_demo_refused",
      entity: "saveUser",
      summary: "Arjun Mehta (Administrator) was refused a change to a login in Users & Roles: locked on the public demo",
      changes: [
        { field: "Action", from: null, to: "saveUser" },
        { field: "Role", from: null, to: "Administrator" },
      ],
    });
  });

  test("every locked action calls the guard straight after its role check", () => {
    const masters = read("src/app/actions/masters.ts");
    for (const name of ["saveHospitalProfile", "saveUser", "clearSignInLock", "saveSecurity"]) {
      const body = masters.slice(masters.indexOf(`export async function ${name}(`));
      const end = body.indexOf("\nexport async function ", 10);
      const fn = end > 0 ? body.slice(0, end) : body;
      const guard = fn.indexOf(`refuseOnPublicDemo(me, "${name}"`);
      expect(guard, `${name} calls refuseOnPublicDemo`).toBeGreaterThan(0);
      // Before anything is read from the database or written.
      for (const touch of ["db.transaction", "db.select", "tx."]) {
        const at = fn.indexOf(touch);
        if (at > 0) expect(guard, `${name}: the guard comes before ${touch}`).toBeLessThan(at);
      }
    }
    const session = read("src/app/actions/session.ts");
    const change = session.slice(session.indexOf("export async function changePassword("));
    expect(change.indexOf('refuseOnPublicDemo(user, "changePassword"')).toBeLessThan(change.indexOf("beginPasswordAttempt("));
    const ai = read("src/app/actions/ai.ts");
    const saveAi = ai.slice(ai.indexOf("export async function saveAiSettings("));
    expect(saveAi.indexOf('refuseOnPublicDemo(me, "saveAiSettings"'), "saveAiSettings calls refuseOnPublicDemo").toBeGreaterThan(0);
    expect(saveAi.indexOf('refuseOnPublicDemo(me, "saveAiSettings"')).toBeLessThan(saveAi.indexOf("db.transaction"));
    const reset = read("src/app/actions/reset.ts");
    expect(reset.indexOf('refuseOnPublicDemo(user, "resetDemo"')).toBeLessThan(reset.indexOf("resetDemoData("));
  });
});

test.describe("the demo seed", () => {
  const seed = read("src/lib/seed/demo-data.ts");

  test("every phone number is fictional and follows the one rule", () => {
    const patients = [...seed.matchAll(/\{ name: "([^"]+)", age: \d+, sex: "[MFO]", phone: "(\d+)"/g)];
    expect(patients.length).toBe(60);
    patients.forEach((m, i) => expect(m[2], m[1]).toBe(`90000${String(i + 1).padStart(5, "0")}`));
    const serial = new Map(patients.map((m, i) => [m[1], i + 1]));
    const attendants = [...seed.matchAll(/patient: "([^"]+)",(?:(?!\n  \},)[\s\S])*?attendantPhone: "(\d+)"/g)];
    expect(attendants.length).toBeGreaterThan(20);
    for (const m of attendants) expect(m[2], `${m[1]}'s attendant`).toBe(`90001${String(serial.get(m[1])).padStart(5, "0")}`);
    // No other ten-digit mobile anywhere in the seed.
    for (const file of ["src/lib/seed/demo-data.ts", "src/lib/seed/hmis-modules.ts", "src/lib/seed/index.ts"]) {
      const others = (read(file).match(/\b[6-9]\d{9}\b/g) ?? []).filter((n) => !/^9000[01]\d{5}$/.test(n));
      expect(others, file).toEqual([]);
    }
  });

  test("every drug the seed prescribes is exactly one stocked item, but the respules (no Respule form yet)", () => {
    const hm = read("src/lib/seed/hmis-modules.ts");
    const stock = [...hm.matchAll(/\{ name: "([^"]+)", form: "([^"]+)", strength: "([^"]+)", rate: (\d+)/g)].map((m, i) => ({
      id: i + 1,
      name: m[1],
      form: m[2],
      strength: m[3],
    }));
    expect(stock.length).toBe(44);
    const rxBlock = seed.slice(seed.indexOf("const RX:"), seed.indexOf("function rxOf"));
    const presets = [...rxBlock.matchAll(/^\s+"([^"]+)":/gm)].map((m) => m[1]);
    expect(presets.length).toBe(17);
    const unmatched = presets.filter((p) => !exactStockMatch(p, stock));
    expect(unmatched).toEqual(["Respule, Levosalbutamol 0.63 mg"]);
  });
});

test.describe("a consultant's photo address", () => {
  test("only a path on this site, never another server", () => {
    for (const ok of ["/consultants/ramesh-varma.png", "/logo.png", "/brand/rf-health-mark.png", " /consultants/a_b-c.1.jpg "]) {
      expect(isSiteAssetPath(ok), ok).toBe(true);
    }
    for (const bad of [
      "", null, undefined, "https://tracker.example.com/p.png", "http://x/y.png", "//tracker.example.com/p.png", "/\tracker.example.com/p.png",
      "javascript:alert(1)", "data:image/png;base64,AAAA", "consultants/a.png", "/consultants/../../etc", "/a//b.png", "/./a.png", "/a b.png", "/a.png?x=1", "/a.png#f",
    ]) {
      expect(isSiteAssetPath(bad as string | null | undefined), String(bad)).toBe(false);
    }
  });

  test("the seed's photos all pass, saveConsultant refuses others, and Book OPD Visit renders only a site path", () => {
    const seed = read("src/lib/seed/index.ts");
    const photos = [...seed.matchAll(/photo: "([^"]+)"/g)].map((m) => m[1]);
    expect(photos.length).toBeGreaterThan(5);
    for (const p of photos) expect(isSiteAssetPath(p), p).toBe(true);
    expect(read("src/app/actions/masters.ts")).toContain("!isSiteAssetPath(values.photoUrl)");
    expect(read("src/app/(app)/patients/[id]/book-opd/page.tsx")).toContain("c.photoUrl && isSiteAssetPath(c.photoUrl)");
  });
});

test("the reset is one transaction under an advisory lock, and the nightly event is written inside it", () => {
  const boot = read("src/lib/db/bootstrap.ts");
  const fn = boot.slice(boot.indexOf("export async function reseed("));
  const tx = fn.indexOf("db.transaction(");
  expect(tx).toBeGreaterThan(0);
  expect(fn.indexOf("pg_try_advisory_xact_lock")).toBeGreaterThan(tx);
  expect(fn.indexOf("await wipe(writer)")).toBeGreaterThan(fn.indexOf("pg_try_advisory_xact_lock"));
  expect(fn.indexOf("await runSeed(writer)")).toBeGreaterThan(fn.indexOf("await wipe(writer)"));
  // No seed write is left floating (an un-awaited forEach would run after the commit).
  for (const f of ["src/lib/seed/demo-data.ts", "src/lib/seed/hmis-modules.ts", "src/lib/seed/index.ts"]) {
    expect(read(f), f).not.toMatch(/forEach\(async/);
  }
  // Every read the seed makes goes through its own handle (the transaction), never the pool: a pooled
  // read would wait on the reset's TRUNCATE locks until the statement timeout.
  const hm = read("src/lib/seed/hmis-modules.ts");
  expect(hm.match(/getBillSummary\([^)]*\)/g)?.every((call) => /, db\)$/.test(call))).toBe(true);
  for (const f of ["src/lib/seed/demo-data.ts", "src/lib/seed/hmis-modules.ts", "src/lib/seed/index.ts"]) {
    // A value import of the pool (a type-only `type db` is fine).
    const names = [...read(f).matchAll(/import \{([^}]*)\} from "@\/lib\/db"/g)].flatMap((m) => m[1].split(",").map((n) => n.trim()));
    expect(names, f).not.toContain("db");
  }
  const route = read("src/app/api/cron/reset-demo/route.ts");
  expect(route).toMatch(/resetDemoData\("the nightly schedule", \(tx, startedAt\) =>\s*recordSecurityEvent\(tx,/);
  expect(route).toContain("status: 409");
});
