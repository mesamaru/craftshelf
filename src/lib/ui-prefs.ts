// アカウントに覚える画面の小さな設定(v02 の PATCH /api/me/prefs)。知らない項目・値は捨てる
export const LIB_SORTS = ["fav", "name", "new", "size", "count"] as const; // ライブラリの並び順(「更新があるもの」は毎回確かめるので覚えない)
export const LANGS = ["ja", "en"] as const; // 表示する言語(0.04.24 から。ブラウザに無ければアカウントのものを使う)
export type UiPrefs = { libSort?: (typeof LIB_SORTS)[number]; lang?: (typeof LANGS)[number] };

export function cleanUi(v: unknown): UiPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: UiPrefs = {};
  if ((LIB_SORTS as readonly unknown[]).includes(o.libSort)) out.libSort = o.libSort as UiPrefs["libSort"];
  if ((LANGS as readonly unknown[]).includes(o.lang)) out.lang = o.lang as UiPrefs["lang"];
  return out;
}
