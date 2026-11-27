// 版の読み方と比べ方(旧 03.xx.xx と新 0.xx.xx。03.99.03 から)
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersion, generationOf, isV03OrLater, isVersion, newerVersion, versionKey } from "~/lib/version";

describe("版の形", () => {
  it("旧 03.xx.xx と新 0.xx.xx を受け付け、ほかは断る", () => {
    for (const v of ["03.99.02", "02.26.00", "0.04.00", "1.00.00"]) expect(isVersion(v)).toBe(true);
    for (const v of ["", "03.99", "0.4.0", "0.04.00.1", "00.04", "v0.04.00", "10.04.00x"]) expect(isVersion(v)).toBe(false);
    expect(versionKey("03.99.02")).toEqual([0, 3, 99, 2]);
    expect(versionKey("0.04.01")).toEqual([0, 4, 1, 0]);
  });

  it("0.04.00 は 03.99.xx の次。文字の並びではなく、大型・メジャー・マイナーの数で比べる", () => {
    expect(compareVersion("0.04.00", "03.99.02")).toBeGreaterThan(0);
    expect(compareVersion("0.04.00", "03.99.99")).toBeGreaterThan(0);
    expect(compareVersion("03.99.03", "03.99.02")).toBeGreaterThan(0);
    expect(compareVersion("0.04.01", "0.04.00")).toBeGreaterThan(0);
    expect(compareVersion("0.10.00", "0.09.99")).toBeGreaterThan(0);
    expect(compareVersion("1.00.00", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersion("03.60.00", "0.04.00")).toBeLessThan(0);
    expect(compareVersion("0.04.00", "0.04.00")).toBe(0);
    expect(["03.62.00", "0.04.00", "03.99.03", "0.05.01"].sort((a, b) => compareVersion(b, a))).toEqual(["0.05.01", "0.04.00", "03.99.03", "03.62.00"]);
  });

  it("形の違うものは、どの版よりも古い", () => {
    expect(compareVersion("", "03.60.00")).toBeLessThan(0);
    expect(compareVersion("03.60.00", "x")).toBeGreaterThan(0);
    expect(newerVersion("03.60.00", "")).toBe("03.60.00");
    expect(newerVersion("03.60.00", "0.04.00")).toBe("0.04.00");
  });

  it("大型(世代)と、v03 以降か", () => {
    expect(generationOf("03.99.02")).toBe(0);
    expect(generationOf("0.04.00")).toBe(0);
    expect(generationOf("1.00.00")).toBe(1);
    expect(isV03OrLater("03.00.00")).toBe(true);
    expect(isV03OrLater("0.04.00")).toBe(true);
    expect(isV03OrLater("02.26.00")).toBe(false);
    expect(isV03OrLater("")).toBe(false);
  });
});

describe("いまの版(VERSION・CHANGELOG)", () => {
  const current = readFileSync("VERSION", "utf8").trim();
  it("新しい形(大型.メジャー.マイナー)で、橋渡しの 03.99.03 より新しく、同じ大型(03.99.03 のパネルが自動アップデートで入れる)", () => {
    expect(current).toMatch(/^\d\.\d{2}\.\d{2}$/);
    expect(compareVersion(current, "03.99.03")).toBeGreaterThan(0);
    expect(compareVersion(current, "0.04.00")).toBeGreaterThanOrEqual(0);
    expect(generationOf(current)).toBe(generationOf("03.99.03"));
  });
  it("CHANGELOG の先頭の見出しが、いまの版", () => {
    expect(readFileSync("CHANGELOG.md", "utf8").match(/^## (\S+) - \d{4}-\d{2}-\d{2} /m)?.[1]).toBe(current);
  });
});

describe("版を受け取るところ", () => {
  // 03.99.03 は、版の一覧は新しい形を読めたが、「いますぐアップデート」の受け取り口だけが旧の形(\d{2}.\d{2}.\d{2})を書いていて 0.04.00 を断った
  it("src の中で、版の形を自前の正規表現(旧の形だけ)で書かない。isVersion で確かめる", () => {
    const old = String.raw`\d{2}\.\d{2}\.\d{2}`;
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && p.replace(/\\/g, "/") !== "src/lib/version.ts" && readFileSync(p, "utf8").includes(old)) hits.push(p);
      }
    };
    walk("src");
    expect(hits).toEqual([]);
  });
});
