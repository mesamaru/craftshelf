// サーバーで共有する接続(起動したときに一度だけ作る)
import { createAuth } from "./auth";
import { createDb } from "./db";
import { readEnv } from "./env";
import { lanFetch, lanInsecureFetch, safeFetch } from "./net";
import { libraryService } from "./library";
import { portService } from "./ports";
import { serverService } from "./servers";
import { setService } from "./sets";
import { eventService } from "./events";
import { scheduleService } from "./schedule";
import { fileService } from "./files";
import { extractService } from "./extract";
import { uploadService } from "./uploads";
import { shareService } from "./shares";
import { tokenService } from "./tokens";
import { versionService } from "./versions";
import { updateService } from "./updates";
import { softwareService } from "./software";
import { backupService } from "./backup";
import { worldService } from "./worlds";
import { modpackService } from "./modpack";
import { telemetryService } from "./telemetry";
import { teamService } from "./teams";
import { jobService } from "./jobs";
import { prefService } from "./prefs";
import { savedService } from "./saved";

// 本番のビルドでは、このファイルが 2 つの束(サーバーの関数 / サーバーのルートと起動時の処理)に別々に入る。
// 中身(データベースを開く・v02 の取り込み・エージェントの列)はプロセスで 1 回だけ作り、両方で同じものを使う
async function build() {
  // 置いてあるバックアップで入れ替える(データベースを開く前・鍵を読む前。自分用の版だけ)
  {
    const first = readEnv();
    if (first.mode === "self") {
      const { applyPendingReimport, applyPendingRestore } = await import("./backup");
      try {
        const aside = await applyPendingRestore(first.v03Dir, first.databaseUrl);
        if (aside) console.log(`[復元] バックアップから戻しました(前のデータは ${aside})`);
      } catch (e) {
        console.error("[復元] 戻せませんでした(前のデータのまま起動します):", e);
      }
      try {
        const aside = applyPendingReimport(first.v03Dir, first.databaseUrl);
        if (aside) console.log(`[v02] 取り込み直します(v03 の前のデータは ${aside})`);
      } catch (e) {
        console.error("[v02] 取り込み直す用意ができませんでした:", e);
      }
    }
  }
  const env = readEnv();
  const db = await createDb(env.databaseUrl, env.migrationsDir);
  // 自分用の版が v02 と同じ /data で初めて起動したら、v02 のデータを取り込む(v02 のデータには書き込まない)
  if (env.mode === "self") {
    const { maybeImportV02 } = await import("./import-v02");
    try {
      const r = await maybeImportV02(db, env);
      if (r) console.log(`[v02] 取り込みました: 利用者 ${r.users.length} 人・サーバー ${r.ptero?.servers ?? 0} 台(結果は /data/v03/import-v02.json)`);
    } catch (e) {
      console.error("[v02] 取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Library } = await import("./import-v02");
    try {
      const r = await maybeImportV02Library(db, env);
      if (r) console.log(`[v02] ライブラリを取り込みました: ${r.items} 件・セット ${r.sets} 個・フォルダのサーバー ${r.folders ?? 0} 台(結果は /data/v03/import-v02-library.json)`);
    } catch (e) {
      console.error("[v02] ライブラリの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Kinds } = await import("./import-v02");
    try {
      const r = await maybeImportV02Kinds(db, env);
      if (r && (r.items || r.uploads)) console.log(`[v02] データパックなどを取り込みました: ${r.items + (r.uploads ?? 0)} 件(結果は /data/v03/import-v02-kinds.json)`);
    } catch (e) {
      console.error("[v02] データパックなどの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02AutoUpdate } = await import("./import-v02");
    try {
      const r = await maybeImportV02AutoUpdate(db, env);
      if (r?.servers.length) console.log(`[v02] 自動更新を引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] 自動更新の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Backups } = await import("./import-v02");
    try {
      const r = await maybeImportV02Backups(db, env);
      if (r && (r.panel || r.worlds.length)) console.log(`[v02] バックアップの設定を引き継ぎました: ${[r.panel ? "パネルの定期バックアップ" : "", ...r.worlds].filter(Boolean).join("、")}`);
    } catch (e) {
      console.error("[v02] バックアップの設定の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Software } = await import("./import-v02");
    try {
      const r = await maybeImportV02Software(db, env);
      if (r?.servers.length) console.log(`[v02] サーバー本体の種類を引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] サーバー本体の種類の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Schedules } = await import("./import-v02");
    try {
      const r = await maybeImportV02Schedules(db, env);
      if (r?.servers.length) console.log(`[v02] サーバーごとの予約を引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] サーバーごとの予約の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Addresses, maybeImportV02BackupConfig, maybeImportV02Stages } = await import("./import-v02");
    try {
      const r = await maybeImportV02Addresses(db, env);
      if (r?.servers.length) console.log(`[v02] 問い合わせのアドレスを引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] 問い合わせのアドレスの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    try {
      const r = await maybeImportV02Stages(db, env);
      if (r?.servers.length) console.log(`[v02] 検証用サーバーの反映先を引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] 検証用サーバーの反映先の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    try {
      const r = await maybeImportV02BackupConfig(db, env);
      if (r?.servers.length) console.log(`[v02] 設定フォルダを退避しない設定を引き継ぎました: ${r.servers.join("、")}`);
    } catch (e) {
      console.error("[v02] 設定フォルダの退避の設定の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Channels } = await import("./import-v02");
    try {
      const r = await maybeImportV02Channels(db, env);
      if (r && (r.team === "all" || r.items.length)) console.log(`[v02] 受け取る版の設定を引き継ぎました: ${[r.team === "all" ? "チームの既定(ベータ版も)" : "", ...r.items].filter(Boolean).join("、")}`);
    } catch (e) {
      console.error("[v02] 受け取る版の設定の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Prefs } = await import("./import-v02");
    try {
      const r = await maybeImportV02Prefs(db, env);
      if (r?.users.length) console.log(`[v02] 見た目の設定を引き継ぎました: ${r.users.join("、")}`);
    } catch (e) {
      console.error("[v02] 見た目の設定の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Notes } = await import("./import-v02");
    try {
      const r = await maybeImportV02Notes(db, env);
      if (r?.files.length) console.log(`[v02] 版のメモを引き継ぎました: ${r.files.length} 個`);
    } catch (e) {
      console.error("[v02] 版のメモの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02SetDescriptions } = await import("./import-v02");
    try {
      const r = await maybeImportV02SetDescriptions(db, env);
      if (r?.sets.length) console.log(`[v02] セットの説明を引き継ぎました: ${r.sets.join("、")}`);
    } catch (e) {
      console.error("[v02] セットの説明の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Ui } = await import("./import-v02");
    try {
      const r = await maybeImportV02Ui(db, env);
      if (r?.users.length) console.log(`[v02] ライブラリの並び順を引き継ぎました: ${r.users.join("、")}`);
    } catch (e) {
      console.error("[v02] ライブラリの並び順の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Backgrounds } = await import("./import-v02");
    try {
      const r = await maybeImportV02Backgrounds(db, env);
      if (r && (r.users.length || r.skipped.length)) console.log(`[v02] 背景画像を引き継ぎました: ${r.users.join("、") || "なし"}${r.skipped.length ? `(引き継げなかったもの ${r.skipped.length} 件。結果は /data/v03/import-v02-background.json)` : ""}`);
    } catch (e) {
      console.error("[v02] 背景画像の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Dash } = await import("./import-v02");
    try {
      const r = await maybeImportV02Dash(db, env);
      if (r?.users.length) console.log(`[v02] ホームのウィジェットの並びを引き継ぎました: ${r.users.join("、")}`);
    } catch (e) {
      console.error("[v02] ホームのウィジェットの並びの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Pins } = await import("./import-v02");
    try {
      const r = await maybeImportV02Pins(db, { ...env, fetch: safeFetch });
      if (r && (r.pinned.length || r.skipped.length)) console.log(`[v02] セットの版の固定を引き継ぎました: ${r.pinned.length} 件(引き継げなかったもの ${r.skipped.length} 件。結果は /data/v03/import-v02-pins.json)`);
    } catch (e) {
      console.error("[v02] セットの版の固定の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Perms } = await import("./import-v02");
    try {
      const r = await maybeImportV02Perms(db, env);
      if (r?.users.length) console.log(`[v02] ユーザーごとの権限を引き継ぎました: ${r.users.map((u) => u.name).join("、")}`);
    } catch (e) {
      console.error("[v02] ユーザーごとの権限の取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Saved } = await import("./import-v02");
    try {
      const r = await maybeImportV02Saved(db, { ...env, fetch: safeFetch });
      if (r && (r.files || r.keepFiles || r.keepVersions.length)) console.log(`[v02] 配布元のファイルを引き継ぎました: ${r.files} 個(結果は /data/v03/import-v02-saved.json)`);
    } catch (e) {
      console.error("[v02] 配布元のファイルの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02Deps, maybeImportV02Shares } = await import("./import-v02");
    try {
      const r = await maybeImportV02Deps(db, env);
      if (r && (r.linked.length || r.skipped.length)) console.log(`[v02] 前提の紐付けを引き継ぎました: ${r.linked.length} 件(引き継げなかったもの ${r.skipped.length} 件。結果は /data/v03/import-v02-deps.json)`);
    } catch (e) {
      console.error("[v02] 前提の紐付けの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    try {
      const r = await maybeImportV02Shares(db, env);
      if (r && (r.links.length || r.skipped.length)) console.log(`[v02] 共有リンクを引き継ぎました: ${r.links.length} 個(引き継げなかったもの ${r.skipped.length} 件。結果は /data/v03/import-v02-shares.json)`);
    } catch (e) {
      console.error("[v02] 共有リンクの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
    const { maybeImportV02SelfUpdate } = await import("./import-v02");
    try {
      if (maybeImportV02SelfUpdate(env)?.auto) console.log("[v02] パネルの自動アップデートを引き継ぎました(安定版だけ)");
    } catch (e) {
      console.error("[v02] パネルの自動アップデートの取り込みに失敗しました(v02 のデータはそのままです):", e);
    }
  }
  const { resendMailer, smtpMailer } = await import("./mail");
  const mailer = !env.mail ? null : env.mail.kind === "resend" ? resendMailer(safeFetch, env.mail.key, env.mail.from) : smtpMailer(env.mail.key, env.mail.from);
  const auth = createAuth(db, { ...env, mailer });
  // 自分用の版は家の中のアドレスにもつなぐ。サービス版は公開されたアドレスだけ(SSRF 対策)
  // エージェントとのやりとりの列(このプロセスに 1 つ)
  const { agentHub } = await import("./agent-hub");
  const hub = agentHub();
  const deps = { agents: hub, db, auth, secret: env.secret, fetch: env.mode === "self" ? lanFetch : safeFetch, allowPrivate: env.mode === "self",
    ...(env.mode === "self" ? { insecureFetch: lanInsecureFetch } : {}),
    ...(env.mode === "self" ? { local: { dataDir: env.dataDir } } : {}) };
  const servers = serverService(deps);
  const library = libraryService(deps);
  const sets = setService(deps);
  const events = eventService(deps);
  const schedules = scheduleService(deps, sets);
  const files = fileService(deps);
  const extract = extractService(deps);
  const software = softwareService(deps);
  const backups = backupService(deps);
  const worlds = worldService(deps);
  const modpacks = modpackService(deps);
  const teams = teamService(deps);
  const { agentService } = await import("./agents");
  const agents = agentService(deps);
  // 利用状況の送信は、同意したパネルから v02 と同じ受け口へ(送る先へのつなぎ方はサービス版と同じ)
  const telemetry = telemetryService({ ...deps, fetch: safeFetch });
  const uploads = uploadService(deps);
  const shares = shareService(deps);
  const tokens = tokenService(deps);
  const ports = portService(deps);
  const jobs = jobService(deps);
  const prefs = prefService(deps);
  const saved = savedService(deps);
  // 前の起動で途中だった処理(処理の一覧)は「中断」にする(リクエストを受ける前に)
  await jobs.recover().catch((e) => console.error("[処理の一覧] 途中だったものを片付けられませんでした:", e));
  // 展開中のまま残った行(変更の履歴)は、中断にする。エージェントの展開は、状態を問い合わせて反映する(つながるのを待つので、起動は待たせない)
  void extract.recover().catch((e) => console.error("[展開] 途中だったものを片付けられませんでした:", e));

  // パネルからの版の切り替え(自分用の版だけ。サービス版は Docker のイメージで入れ替える)
  const versions = env.mode === "self" ? versionService({ fetch: safeFetch, dataDir: env.dataDir }) : null;
  versions?.confirmStarted();
  // 自動アップデートと「この更新の前に戻す」(自分用の版だけ)
  const updates = versions ? updateService(deps, versions, backups) : null;
  return { env, db, mailer, auth, hub, servers, library, sets, events, schedules, files, extract, software, backups, worlds, modpacks, teams, agents, telemetry, uploads, shares, tokens, ports, versions, updates, jobs, prefs, saved };
}
type Instance = Awaited<ReturnType<typeof build>>;
const once = globalThis as { __craftshelf?: Promise<Instance> };
export const { env, db, mailer, auth, hub, servers, library, sets, events, schedules, files, extract, software, backups, worlds, modpacks, teams, agents, telemetry, uploads, shares, tokens, ports, versions, updates, jobs, prefs, saved } = await (once.__craftshelf ??= build());
