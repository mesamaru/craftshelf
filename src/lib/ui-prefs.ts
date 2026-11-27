// アカウントに覚える画面の小さな設定(v02 の PATCH /api/me/prefs)。知らない項目・値は捨てる
export const LIB_SORTS = ["fav", "name", "new", "size", "count"] as const; // ライブラリの並び順(「更新があるもの」は毎回確かめるので覚えない)
export const LANGS = ["ja", "en"] as const; // 表示する言語(0.04.24 から。ブラウザに無ければアカウントのものを使う)
// はじめの設定ガイドの「閉じた」「使わない」にした手順(0.04.25 から。src/lib/setup-card.tsx)
export type SetupPrefs = { closed?: boolean; skip?: string[] };
export type UiPrefs = { libSort?: (typeof LIB_SORTS)[number]; lang?: (typeof LANGS)[number]; setup?: SetupPrefs };

export function cleanUi(v: unknown): UiPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: UiPrefs = {};
  if ((LIB_SORTS as readonly unknown[]).includes(o.libSort)) out.libSort = o.libSort as UiPrefs["libSort"];
  if ((LANGS as readonly unknown[]).includes(o.lang)) out.lang = o.lang as UiPrefs["lang"];
  if (o.setup && typeof o.setup === "object") {
    const s = o.setup as Record<string, unknown>;
    const skip = Array.isArray(s.skip) ? [...new Set(s.skip.filter((k): k is string => typeof k === "string" && /^[a-z]{1,20}$/.test(k)))].slice(0, 10) : [];
    out.setup = { ...(s.closed === true ? { closed: true } : {}), ...(skip.length ? { skip } : {}) };
  }
  return out;
}
