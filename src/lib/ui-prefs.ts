// アカウントに覚える画面の小さな設定(v02 の PATCH /api/me/prefs)。知らない項目・値は捨てる
export const LIB_SORTS = ["fav", "name", "new", "size", "count"] as const; // ライブラリの並び順(「更新があるもの」は毎回確かめるので覚えない)
export type UiPrefs = { libSort?: (typeof LIB_SORTS)[number] };

export function cleanUi(v: unknown): UiPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: UiPrefs = {};
  if ((LIB_SORTS as readonly unknown[]).includes(o.libSort)) out.libSort = o.libSort as UiPrefs["libSort"];
  return out;
}
