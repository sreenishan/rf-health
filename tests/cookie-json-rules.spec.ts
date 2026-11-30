import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { cookieJson, cookieText, parseCookieJson } from "../src/lib/cookie-json";

/**
 * Cookies written as encodeURIComponent(...) arrive either as set (a browser's
 * request) or one layer lighter (the render after a server action's redirect,
 * through Next's forwarded cookie header). Every reader must cope with both,
 * and a "%" in the text must never throw the value away.
 */

const REPO = path.join(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");

const JSON_READERS = [
  "src/lib/flash.ts",
  "src/lib/registration-draft.ts",
  "src/lib/rx-draft.ts",
  "src/lib/history-draft.ts",
  "src/lib/casualty-draft.ts",
];
const TEXT_READERS = ["src/app/(app)/surgeries/_lib/draft.ts"];

test.describe("cookie JSON decoding", () => {
  const value = { message: "Echo: LV Ejection Fraction (%) must be between 5 and 85.", id: "x1" };

  test("plain JSON holding a % parses as it is", () => {
    const plain = JSON.stringify(value);
    expect(cookieJson(plain)).toBe(plain);
    expect(parseCookieJson(plain)).toEqual(value);
  });

  test("URI-encoded JSON holding a % is decoded once and parses", () => {
    const encoded = encodeURIComponent(JSON.stringify(value));
    expect(encoded.startsWith("%7B")).toBe(true);
    expect(parseCookieJson(encoded)).toEqual(value);
  });

  test("arrays, plain and encoded", () => {
    const arr = [{ f: "BSA (%)" }, 50, "100%"];
    expect(parseCookieJson(JSON.stringify(arr))).toEqual(arr);
    expect(parseCookieJson(encodeURIComponent(JSON.stringify(arr)))).toEqual(arr);
  });

  test("garbage and empty values give null without throwing", () => {
    for (const bad of ["%E0%A4%A", "100%", "%", "{not json", "[1,", "abc", "", undefined, null]) {
      expect(() => parseCookieJson(bad)).not.toThrow();
      expect(parseCookieJson(bad)).toBeNull();
    }
  });
});

test.describe("cookie text decoding", () => {
  test("encoded and plain text both read back, a % never throws", () => {
    const reason = "Theatre 2 is 100% booked; move to 3 (Dr. A's list)";
    expect(cookieText(encodeURIComponent(reason))).toBe(reason);
    expect(cookieText(reason)).toBe(reason);
    expect(cookieText("50%")).toBe("50%");
    expect(cookieText("%E0%A4%A")).toBe("%E0%A4%A");
    expect(cookieText("")).toBe("");
    expect(cookieText(undefined)).toBe("");
  });
});

test.describe("every encode-then-decode cookie reader uses the shared helper", () => {
  for (const file of JSON_READERS) {
    test(file, () => {
      const src = read(file);
      expect(src).toContain('import { cookieJson } from "@/lib/cookie-json";');
      expect(src).toContain("JSON.parse(cookieJson(raw))");
      expect(src).not.toContain("decodeURIComponent(");
    });
  }
  for (const file of TEXT_READERS) {
    test(file, () => {
      const src = read(file);
      expect(src).toContain('import { cookieText } from "@/lib/cookie-json";');
      expect(src).not.toContain("decodeURIComponent(");
    });
  }

  test("no other source file decodes a cookie by hand", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.tsx?$/.test(e.name) && read(rel).includes("decodeURIComponent(")) hits.push(rel);
      }
    };
    walk("src");
    // cookie-json.ts is the helper; return-path.ts decodes a URL path, not a cookie.
    expect(hits.sort()).toEqual(["src/lib/cookie-json.ts", "src/lib/return-path.ts"]);
  });
});
