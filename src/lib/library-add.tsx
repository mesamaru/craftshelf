// 「＋ 追加」のシート: 配布元で探す / ページの URL から / ファイルをアップロード(自分用の版だけ)してライブラリに足す
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { addLibraryItem, addLibraryItemFromUrl, type libraryCatalog, searchCatalog } from "./library-api";
import { ITEM_TYPES, ITEM_TYPE_IDS, type ItemType, PLATFORMS, PLATFORM_IDS, SHADER_LOADERS, mcCompare } from "./platforms";
import { SOURCE_LABEL, type Source, pageUrl, pluginOnly } from "./sources";
import { AddonIcon } from "./type-icon";
import { Btn, Chip, ChipBar, Info, Seg, Sheet } from "./ui";

const message = (e: unknown) => (e instanceof Error ? e.message : "うまくいきませんでした");
type Catalog = Awaited<ReturnType<typeof libraryCatalog>>;
export type AddMode = "find" | "url" | "upload";
type Mode = AddMode;

/** ライブラリが変わったとき(足した・外した)に送る。枠の数と、ライブラリの画面が読み直す */
export const LIBRARY_CHANGED = "craftshelf:library";
export const libraryChanged = () => window.dispatchEvent(new Event(LIBRARY_CHANGED));

export function AddSheet({ cat, local, initial = "find", onClose }: { cat: Catalog | null; local: boolean; initial?: Mode; onClose: () => void }) {
  const modes: [Mode, string][] = [["find", "探す"], ["url", "URL"], ...(local ? [["upload", "アップロード"] as [Mode, string]] : [])];
  const [mode, setMode] = useState<Mode>(modes.some(([m]) => m === initial) ? initial : "find");
  return (
    <Sheet title="追加" onClose={onClose}>
      <Seg label="足し方" value={mode} options={modes} onChange={setMode} />
      {mode === "find" && <AddFromSource sources={(cat?.sources as Source[] | undefined) ?? ["modrinth", "spigot"]} have={new Set(cat?.items.map((i) => `${i.source}:${i.projectId}`))}
        versions={[...new Set((cat?.items ?? []).flatMap((i) => i.mc))].sort((a, b) => mcCompare(b, a)).slice(0, 20)} />}
      {mode === "url" && <AddFromUrl />}
      {mode === "upload" && <Upload />}
    </Sheet>
  );
}

// 配布元で探して足す(0.04.47 から): 種類を丸いボタンで選び、その種類を探せる配布元だけを出す。種類・配布元・絞り込みを変えたら探し直す。
// 開いたときは、いまの種類の人気のものを出す
const TYPE_ORDER: ItemType[] = ["mod", "plugin", "datapack", "resourcepack", "shader", "modpack"];
// versions: MC の候補(ライブラリのアイテムの対応 MC の新しいもの)
function AddFromSource({ sources, have, versions }: { sources: Source[]; have: Set<string>; versions: string[] }) {
  const search = useServerFn(searchCatalog);
  const add = useServerFn(addLibraryItem);
  const [type, setType] = useState<ItemType>("plugin");
  const usable = sources.filter((s) => type === "plugin" || !pluginOnly(s));
  const [source, setSource] = useState<Source>("modrinth");
  const src = usable.includes(source) ? source : usable[0] ?? "modrinth";
  const [query, setQuery] = useState("");
  // 絞り込み(動くサーバーの種類・Minecraft のバージョン。v02 と同じ)。サーバーの種類はアドオンの種類が合うものだけ
  const [platform, setPlatform] = useState("");
  const [mc, setMc] = useState("");
  const [mcUsed, setMcUsed] = useState(""); // 探すのに使う MC(Enter・欄を離れたときに決める)
  const fits = PLATFORM_IDS.filter((p) => PLATFORMS[p].type === type);
  const [loader, setLoader] = useState(""); // シェーダーの動く仕組み(Modrinth だけ)
  const shaderLoader = type === "shader" && src === "modrinth" && loader in SHADER_LOADERS ? loader : "";
  const filtered = (fits.some((p) => p === platform) ? 1 : 0) + (shaderLoader ? 1 : 0) + (mcUsed ? 1 : 0);
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchCatalog>> | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const seq = useRef(0); // 前の検索の答えが、あとから来て上書きしないように
  const find = async () => {
    const n = ++seq.current;
    setError("");
    setBusy("find");
    try {
      const pf = fits.some((p) => p === platform) ? platform : "";
      const r = await search({ data: { query, type, source: src, ...(pf ? { platform: pf } : {}), ...(shaderLoader ? { loader: shaderLoader } : {}), ...(mcUsed && src !== "spigot" ? { mc: mcUsed } : {}) } });
      if (n === seq.current) setHits(r);
    } catch (e) {
      if (n === seq.current) { setError(message(e)); setHits(null); }
    } finally {
      if (n === seq.current) setBusy("");
    }
  };
  // 種類・配布元・絞り込みを変えたら(と、開いたとき)探し直す。名前は Enter か「探す」で、MC は Enter か欄を離れたときに決める
  useEffect(() => { find(); }, [type, src, platform, shaderLoader, mcUsed]);
  const clear = () => { setPlatform(""); setLoader(""); setMc(""); setMcUsed(""); };
  const applyMc = () => (mc.trim() === mcUsed ? find() : setMcUsed(mc.trim()));
  const pick = async (projectId: string) => {
    setBusy(projectId);
    setError("");
    try {
      await add({ data: { projectId, source: src, type } });
      setAdded((x) => new Set(x).add(`${src}:${projectId}`));
      libraryChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <>
      <form className="chips" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <input className="input grow" type="search" placeholder="名前(空なら人気順)" aria-label="名前で探す" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Btn kind="pri" sm type="submit" disabled={busy === "find"}>{busy === "find" ? "探しています…" : "探す"}</Btn>
      </form>
      <ChipBar label="種類">
        {TYPE_ORDER.map((x) => <Chip key={x} on={x === type} onClick={() => setType(x)}>{ITEM_TYPES[x]}</Chip>)}
      </ChipBar>
      <ChipBar label="配布元">
        {usable.map((x) => <Chip key={x} on={x === src} onClick={() => setSource(x)}>{SOURCE_LABEL[x]}</Chip>)}
      </ChipBar>
      {src !== "spigot" && (
        <div className="chips">
          {fits.length > 0 && (
            <select className="chip" value={fits.some((p) => p === platform) ? platform : ""} aria-label="動くサーバーの種類で絞る" onChange={(e) => setPlatform(e.target.value)}>
              <option value="">サーバーの種類: すべて</option>
              {fits.map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}
            </select>
          )}
          {type === "shader" && src === "modrinth" && (
            <select className="chip" value={shaderLoader} aria-label="シェーダーの対応で絞る" onChange={(e) => setLoader(e.target.value)}>
              <option value="">対応: すべて</option>
              {Object.entries(SHADER_LOADERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          )}
          <input className="chip version" placeholder="MC(例 1.21.4)" value={mc} maxLength={10} list="add-mc-versions" onChange={(e) => setMc(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyMc(); } }} onBlur={() => mc.trim() !== mcUsed && setMcUsed(mc.trim())} aria-label="Minecraft のバージョンで絞る" />
          <datalist id="add-mc-versions">{versions.map((v) => <option key={v} value={v} />)}</datalist>
          {filtered > 0 && <button type="button" className="link small" onClick={clear}>{`条件を消す(${filtered})`}</button>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {hits && (
        <section className="group" aria-busy={busy === "find"}>
          {hits.length === 0 && <p className="row muted">見つかりませんでした。名前や絞り込みを変えてみてください。</p>}
          {hits.map((h) => {
            const key = `${src}:${h.projectId}`;
            return (
              <div className="row" key={h.projectId}>
                <AddonIcon type={type} url={h.iconUrl} />
                <span className="mid">
                  <a className="ttl name" href={pageUrl(src, h.projectId, h.slug)} target="_blank" rel="noreferrer noopener" translate="no">{h.title}</a>
                  <span className="sub" translate="no">{h.summary}</span>
                  <span className="sub">{[h.author && `作: ${h.author}`, h.downloads > 0 && `ダウンロード ${h.downloads.toLocaleString()}`].filter(Boolean).join(" · ")}</span>
                </span>
                {have.has(key) || added.has(key) ? <span className="trail muted small">登録済み</span>
                  : <Btn kind="tint" sm disabled={!!busy} onClick={() => pick(h.projectId)}>{busy === h.projectId ? "足しています…" : "足す"}</Btn>}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}

// 配布元のページの URL から足す
function AddFromUrl() {
  const add = useServerFn(addLibraryItemFromUrl);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const r = await add({ data: { url } });
      setNote(`${r.title} を足しました`);
      setUrl("");
      libraryChanged();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="chips" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input className="input" type="url" placeholder="ページの URL(Modrinth・SpigotMC・CurseForge・Hangar)" aria-label="配布元のページの URL" value={url} disabled={busy} onChange={(e) => setUrl(e.target.value)} />
      <button className="btn pri" type="submit" disabled={busy || !url.trim()}>{busy ? "足しています…" : "足す"}</button>
      {note && <p className="muted" role="status" translate="no">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

// ファイルをアップロード(自分用の版だけ)。jar を調べて、名前と版・動くサーバーの種類を読み取る。
// いくつでも・フォルダごと(中の .jar だけ)・ドラッグ&ドロップでも選べる。1 つずつ順に送る
export const isAddon = (f: File) => /[.](jar|zip|mrpack)$/i.test(f.name);
export async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  type Entry = { isFile: boolean; isDirectory: boolean; file?: (ok: (f: File) => void, ng: () => void) => void;
    createReader?: () => { readEntries: (ok: (l: Entry[]) => void, ng: () => void) => void } };
  const out: File[] = [];
  const walk = async (e: Entry, inDir: boolean): Promise<void> => {
    if (e.isFile && e.file) {
      const f = await new Promise<File | null>((ok) => e.file!(ok, () => ok(null)));
      if (f && (!inDir || isAddon(f))) out.push(f);
    } else if (e.isDirectory && e.createReader) {
      const reader = e.createReader();
      for (;;) {
        const batch = await new Promise<Entry[]>((ok) => reader.readEntries(ok, () => ok([])));
        if (!batch.length) break;
        for (const x of batch) await walk(x, true);
      }
    }
  };
  const entries = Array.from(dt.items ?? []).filter((i) => i.kind === "file")
    .map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.length || entries.some((e) => !e)) return Array.from(dt.files ?? []);
  for (const e of entries) await walk(e!, false);
  return out;
}

/** ファイルを 1 つずつ送ってライブラリに載せる(「＋ 追加」のシートと、ライブラリの画面のドラッグ&ドロップの欄で使う) */
export function useUploader() {
  const [busy, setBusy] = useState("");
  const [type, setType] = useState(""); // 種類(空なら中身から読む)
  const [results, setResults] = useState<{ name: string; ok: boolean; text: string }[]>([]);
  const send = async (list: File[]) => {
    if (!list.length) {
      setResults([{ name: "", ok: false, text: "jar・zip のファイルが見つかりませんでした" }]);
      return;
    }
    const out: typeof results = [];
    for (const [i, f] of list.entries()) {
      setBusy(`送っています… ${i + 1} / ${list.length}`);
      try {
        // 決めた種類は、それに合う形のファイル(jar はプラグイン・Mod、zip・mrpack はそれ以外)にだけ使う
        const t = type && /[.]jar$/i.test(f.name) === (type === "plugin" || type === "mod") ? type : "";
        const res = await fetch(`/api/library/upload?filename=${encodeURIComponent(f.name)}${t ? `&type=${t}` : ""}`, { method: "POST", body: f });
        const j = await res.json();
        out.push(res.ok ? { name: f.name, ok: true, text: `${j.title} ${j.version}(${(ITEM_TYPES as Record<string, string>)[j.projectType] ?? j.projectType})` } : { name: f.name, ok: false, text: j.message });
      } catch {
        out.push({ name: f.name, ok: false, text: "送れませんでした" });
      }
      setResults([...out]);
    }
    setBusy("");
    libraryChanged();
  };
  const pick = (files: FileList | null, folder: boolean) => {
    const l = Array.from(files ?? []);
    if (l.length) send(folder ? l.filter(isAddon) : l);
  };
  return { busy, results, send, pick, clear: () => setResults([]), type, setType };
}

/** 送った結果の一覧 */
export function UploadResults({ results }: { results: { name: string; ok: boolean; text: string }[] }) {
  const ok = results.filter((r) => r.ok).length;
  return <>
    {results.length > 1 && <p className="muted">{`${results.length} 個のうち ${ok} 個を載せました`}</p>}
    {results.length > 0 && (
      <section className="group">
        {results.map((r, i) => <p key={i} className={`row ${r.ok ? "muted" : "error"}`} translate="no">{r.name ? `${r.name}: ` : ""}{r.ok ? `載せました — ${r.text}` : r.text}</p>)}
      </section>
    )}
  </>;
}

function Upload() {
  const { busy, results, send, pick, type, setType } = useUploader();
  const [over, setOver] = useState(false);
  return (
    <>
      <div className={`drop${over ? " on" : ""}`}
        onDragOver={(e) => { if (busy || !e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { if (busy) return; e.preventDefault(); setOver(false); droppedFiles(e.dataTransfer).then(send); }}>
        <span>{busy || (over ? "ここで離すと送ります" : "ここにドロップ")}</span>
        <span className="chips">
          <label className="btn sm">ファイル<input type="file" accept=".jar,.zip,.mrpack" multiple hidden disabled={!!busy} onChange={(e) => { pick(e.target.files, false); e.target.value = ""; }} /></label>
          <label className="btn sm">フォルダ<input type="file" multiple hidden disabled={!!busy} {...{ webkitdirectory: "" }} onChange={(e) => { pick(e.target.files, true); e.target.value = ""; }} /></label>
        </span>
      </div>
      <section className="group">
        <div className="row">
          <span>種類</span>
          <select className="trail" value={type} disabled={!!busy} onChange={(e) => setType(e.target.value)} aria-label="載せる種類">
            <option value="">中身から読む</option>
            {ITEM_TYPE_IDS.map((t) => <option key={t} value={t}>{ITEM_TYPES[t]}</option>)}
          </select>
        </div>
      </section>
      <p className="muted small">jar・zip・mrpack、1 つ 1 GB まで
        <Info><span>配布元に無いプラグイン・Mod(jar)と、データパック・リソースパック・シェーダー・Modパック(zip・mrpack)を、ファイルのままライブラリに載せます。jar は中の plugin.yml・fabric.mod.json などから名前・版・動くサーバーの種類を、zip は pack.mcmeta・shaders/ などから種類を読み取り、同じ名前のものは新しい版として足します。置き場所は設定の「保存先」で決められます(1 つ 1 GB まで)。</span></Info>
      </p>
      <UploadResults results={results} />
    </>
  );
}
