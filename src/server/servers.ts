// サーバーと Pterodactyl の接続・フォルダでつなぐサーバー(自分用の版だけ)。どの処理も、選んでいるチームの中だけを読み書きする
import { STATE_LABELS } from "~/lib/platforms";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { and, asc, count, eq } from "drizzle-orm";
import type { Auth } from "./auth";
import type { Db } from "./db";
import { agentServer, localServer, member, memberServer, memberServerLimit, pteroConnection, server, serverProfile, serverSoftware, user as userTable } from "./db/schema";
import { HttpError, requireTeam } from "./guard";
import { type FetchLike, UnsafeUrlError, checkPublicUrl, isPublicAddress } from "./net";
import { type Ping, gamePort, parseAddress, ping } from "./mcping";
import { POWER_SIGNALS, type PowerSignal, PteroError, type Resources, archiverOf, forgetPteroReadsFor, inBackground, pteroClient } from "./ptero";
import { eventService } from "./events";
import { checkRoot, detectFromJar, localClient } from "./local";
import { hint, open, seal } from "./secrets";
import { type AgentHub, agentClient } from "./agent-hub";
import type { PteroClient } from "./ptero";

// 無料で使える範囲
// (サーバーの台数に上限は無い。03.72.00 から)
export const SERVER_LIMITS = { connectionsPerTeam: 5 };

// allowPrivate: 自分用の版では、家の中のアドレス・http のパネルも登録できる
// local: 自分用の版だけ。フォルダでつなぐサーバーを使えるようにする(dataDir はパネルのデータの場所。サーバーにはできない)
export type Deps = { db: Db; auth: Auth; secret: string; fetch: FetchLike; allowPrivate?: boolean; insecureFetch?: FetchLike; local?: { dataDir: string; extract?: import("./local").ExtractOpts }; agents?: AgentHub };

// Pterodactyl からのエラーは、画面に出せる言葉にして返す
export async function remote<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PteroError || e instanceof UnsafeUrlError) throw new HttpError(502, e.message);
    throw e;
  }
}

/** ワールドのフォルダ(server.properties の level-name。読めない・フォルダの外を指すときは world) */
export async function worldOf(client: PteroClient, remoteId: string) {
  const props = await client.readFile(remoteId, "server.properties").catch(() => null);
  const level = props?.match(/^\s*level-name\s*=\s*(.*?)\s*$/m)?.[1].replace(/\\/g, "/").replace(/\/+$/, "") ?? "";
  return level && !level.startsWith("/") && !level.split("/").includes("..") ? level : "world";
}

const sealContext = (teamId: string, id: string) => `ptero:${teamId}:${id}`;
const rconContext = (serverId: string) => `rcon:${serverId}`;
const CONTROLS = ["none", "command", "docker"] as const;
// パネルの PC でコマンドを動かせる操作(フォルダのサーバーの起動・停止の設定・フォルダをたどる・足す)は、役割が管理者以上のときだけ。
// member:update は役割だけが持つ(メンバーごとの足し引きで配れない)ので、それで確かめる
const HOST_ADMIN: { member: "update"[] } = { member: ["update"] };
const oneLine = (v: unknown, max: number, what: string) => {
  const s = String(v ?? "").trim();
  if (s.length > max || /[\r\n\0]/.test(s)) throw new HttpError(400, `${what}は 1 行・${max} 文字までです`);
  return s;
};

// 証明書を確かめない設定のパネルは、自分用の版だけ確かめずにつなぐ(サービス版は設定があっても確かめる)
const pteroFetch = (deps: Deps, insecure: boolean) => (insecure && deps.allowPrivate && deps.insecureFetch) || deps.fetch;

async function connectionOf(deps: Deps, teamId: string, id: string) {
  const { db, secret, fetch } = deps;
  const [c] = await db.select().from(pteroConnection).where(and(eq(pteroConnection.id, id), eq(pteroConnection.teamId, teamId)));
  if (!c) throw new HttpError(404, "接続が見つかりません");
  return { row: c, client: pteroClient(c.url, open(secret, c.apiKeySealed, sealContext(teamId, c.id)), pteroFetch(deps, c.insecure), fetch) };
}

// チームのサーバーと、それを操作する Pterodactyl のクライアント(ほかのチームのものは 404)
// 操作する人(requireTeam の結果)。役割は API トークンならトークンの、そうでなければチームでのもの
export type Who = { teamId: string; user: { id: string }; apiKey?: { role: string } | null; role?: string };

/** 割り当てで使えるサーバーの ID(すべて使えるなら null)。管理者・オーナーは制限しない */
export async function serverScope(deps: Deps, who: Who): Promise<Set<string> | null> {
  // requireTeam が読んだ役割があれば、それを使う(同じ呼び出しの中で役割を読み直さない)
  const role = who.role ?? who.apiKey?.role ?? (await deps.db.select({ role: member.role }).from(member)
    .where(and(eq(member.organizationId, who.teamId), eq(member.userId, who.user.id))))[0]?.role ?? "";
  if (!role) return new Set(); // メンバーでない(外された)人には何も見せない
  if (role.split(",").some((r) => r === "owner" || r === "admin")) return null;
  const [limit] = await deps.db.select().from(memberServerLimit).where(and(eq(memberServerLimit.teamId, who.teamId), eq(memberServerLimit.userId, who.user.id)));
  if (!limit) return null;
  return new Set((await deps.db.select({ id: memberServer.serverId }).from(memberServer)
    .where(and(eq(memberServer.teamId, who.teamId), eq(memberServer.userId, who.user.id)))).map((r) => r.id));
}

/** 割り当てられていないサーバーなら断る */
export async function needServerAccess(deps: Deps, who: Who, serverId: string) {
  const scope = await serverScope(deps, who);
  if (scope && !scope.has(serverId)) throw new HttpError(403, "このサーバーは、管理者から割り当てられていません");
}

/**
 * チームのサーバーと、操作するためのクライアント。who(操作する人)を渡すと、割り当てられたサーバーかも確かめる。
 * チームの ID だけを渡すのは、人の操作ではないとき(予約・まとめての読み取り)だけ
 */
export async function serverOf(deps: Deps, who: Who | string, id: string) {
  const teamId = typeof who === "string" ? who : who.teamId;
  const [s] = await deps.db.select().from(server).where(and(eq(server.id, id), eq(server.teamId, teamId)));
  if (!s) throw new HttpError(404, "サーバーが見つかりません");
  if (typeof who !== "string") await needServerAccess(deps, who, s.id);
  if (s.kind === "local") {
    if (!deps.local) throw new HttpError(400, "フォルダのサーバーは、自分で動かす CraftShelf だけで使えます");
    const [l] = await deps.db.select().from(localServer).where(eq(localServer.serverId, s.id));
    if (!l) throw new HttpError(404, "サーバーのフォルダの設定が見つかりません");
    let root: string;
    try {
      root = checkRoot(l.rootDir, deps.local.dataDir);
    } catch (e) {
      throw new HttpError(502, (e as Error).message);
    }
    const rconPassword = l.rconPasswordSealed ? open(deps.secret, l.rconPasswordSealed, rconContext(s.id)) : "";
    const client = localClient(root, deps.fetch, { control: l.control, startCmd: l.startCmd, stopCmd: l.stopCmd, container: l.container, rconPort: l.rconPort, rconPassword }, deps.local.extract);
    return { row: s, client, remoteId: s.id };
  }
  if (s.kind === "agent") {
    const [a] = await deps.db.select().from(agentServer).where(eq(agentServer.serverId, s.id));
    if (!a || !deps.agents) throw new HttpError(404, "エージェントのサーバーの設定が見つかりません");
    return { row: s, client: agentClient(deps.agents, a.agentId, a.key, deps.fetch) as unknown as PteroClient, remoteId: s.id };
  }
  if (s.kind !== "ptero" || !s.pteroConnectionId || !s.remoteId) throw new HttpError(400, "このサーバーはまだ操作できません");
  const { client } = await connectionOf(deps, teamId, s.pteroConnectionId);
  return { row: s, client, remoteId: s.remoteId };
}

const POWER_LABEL: Record<PowerSignal, string> = { start: "起動", stop: "停止", restart: "再起動", kill: "強制停止" };
const STATUS_TTL = 10_000; // 状態を覚えておく時間(ms。開いている人・画面が多くても、10 秒に 1 回だけ読む)
const STATUS_PARALLEL = 8; // 状態を読むときの、外への同時の問い合わせ
type Status = Resources & { ping: Ping | null };

export function serverService(deps: Deps) {
  const { db, auth, secret, fetch } = deps;
  const { record } = eventService(deps);
  const addresses = new Map<string, { host: string; port: number; at: number }>(); // Pterodactyl の割り当て(10 分おぼえておく)

  // 状態を読んだ結果の覚え(チーム・サーバーごと。権限は覚えの手前で確かめる。失敗も覚える = つながらないサーバーを続けて叩かない)
  const statusMemo = new Map<string, { at: number; p: Promise<Status> }>();
  function remembered(teamId: string, id: string): Promise<Status> {
    const now = Date.now();
    for (const [k, v] of statusMemo) if (now - v.at > STATUS_TTL) statusMemo.delete(k);
    const key = `${teamId}:${id}`;
    let hit = statusMemo.get(key);
    if (!hit) statusMemo.set(key, (hit = { at: now, p: inBackground(() => readStatus(teamId, id)) })); // 操作の後に回す
    return hit.p;
  }
  async function readStatus(teamId: string, id: string): Promise<Status> {
    const { row, client, remoteId } = await serverOf(deps, teamId, id); // 権限は呼び出し側で確かめてある(まとめての読み取り)
    const r = await remote(() => client.resources(remoteId));
    const p = r.state === "offline" ? null : await pingOf(row, client, remoteId);
    // フォルダのサーバーで動いているかわからないときは、問い合わせの結果で決める(v02 と同じ)
    const state = r.state === "unknown" && row.kind === "local" ? (p ? "running" : "offline") : r.state;
    return { ...r, state, ping: p };
  }

  /** Minecraft の Server List Ping(人数・名前の一部・応答の速さ)。つながらなければ null */
  async function pingOf(row: typeof server.$inferSelect, client: PteroClient, remoteId: string): Promise<Ping | null> {
    try {
      // 手で入れたアドレスがあれば、そこに問い合わせる(サービス版は公開されたアドレスだけ)
      const manual = row.pingAddress ? parseAddress(row.pingAddress) : null;
      if (manual) return await ping(manual.host, manual.port, { publicOnly: deps.allowPrivate ? undefined : isPublicAddress });
      if (row.kind === "agent") return await (client as unknown as { ping: () => Promise<Ping> }).ping();
      if (row.kind === "local") return await ping("127.0.0.1", gamePort(await client.readFile(remoteId, "server.properties")));
      let a = addresses.get(row.id);
      if (!a || Date.now() - a.at > 600_000) {
        const list = await client.allocations(remoteId);
        const d = list.find((x) => x.isDefault) ?? list[0];
        if (!d) return null;
        let host = d.alias || d.ip;
        if (!host || host === "0.0.0.0" || host === "::") {
          // どこでも受けるときは、パネルと同じ名前で問い合わせる
          const [c] = await db.select({ url: pteroConnection.url }).from(pteroConnection).where(eq(pteroConnection.id, row.pteroConnectionId ?? ""));
          host = c ? new URL(c.url).hostname : "";
        }
        if (!host) return null;
        a = { host, port: d.port, at: Date.now() };
        addresses.set(row.id, a);
      }
      // サービス版は、公開されたアドレスだけに問い合わせる(家の中・クラウドの内側へつながせない)
      return await ping(a.host, a.port, { publicOnly: deps.allowPrivate ? undefined : isPublicAddress });
    } catch {
      return null;
    }
  }

  // 追加した Pterodactyl のサーバーの種類を、ファイル・jar の名前・egg から決める(わからなければそのまま)
  async function detectAdded(client: ReturnType<typeof pteroClient>, rows: { id: string; remoteId: string }[]) {
    const { detectServer } = await import("./software");
    for (const r of rows) {
      try {
        const d = await detectServer(client, r.remoteId, await client.details(r.remoteId).catch(() => undefined));
        if (d.platform) await db.insert(serverProfile).values({ serverId: r.id, platform: d.platform, mcVersion: d.mcVersion }).onConflictDoNothing();
        if (d.software && d.software !== d.platform) await db.insert(serverSoftware).values({ serverId: r.id, jar: "", software: d.software }).onConflictDoNothing();
      } catch { /* 読めないサーバーは、あとで画面から決める */ }
    }
  }

  return {
    /** Pterodactyl パネルを登録する。キーで一覧が取れることを確かめてから保存する */
    async addConnection(headers: Headers, input: { name: string; url: string; apiKey: string; insecure?: boolean }) {
      const { teamId, user } = await requireTeam(auth, headers, { server: ["create"] });
      const name = input.name.trim().slice(0, 60) || "Pterodactyl";
      const apiKey = input.apiKey.trim();
      if (!/^ptlc_[A-Za-z0-9]{10,100}$/.test(apiKey)) throw new HttpError(400, "Client API キー(ptlc_…)を入力してください");
      let url: string;
      try {
        url = checkPublicUrl(input.url, deps.allowPrivate);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      const [{ n }] = await db.select({ n: count() }).from(pteroConnection).where(eq(pteroConnection.teamId, teamId));
      if (n >= SERVER_LIMITS.connectionsPerTeam) throw new HttpError(400, `登録できるパネルは ${SERVER_LIMITS.connectionsPerTeam} つまでです`);

      const insecure = !!input.insecure && !!deps.allowPrivate;
      const servers = await remote(() => pteroClient(url, apiKey, pteroFetch(deps, insecure), fetch).servers());
      const id = randomUUID();
      await db.insert(pteroConnection).values({
        id, teamId, name, url, apiKeySealed: seal(secret, apiKey, sealContext(teamId, id)), apiKeyHint: hint(apiKey), createdBy: user.id, insecure,
      });
      await record({ teamId, userId: user.id, kind: "admin", action: "Pterodactyl パネルを登録", target: name, detail: insecure ? `${url}(証明書を確かめない)` : url });
      return { id, servers };
    },

    /** 「読み直す」: チームのパネルへの問い合わせの覚え(30 秒など)と、サーバーの状態の覚えを捨てる。次に読むときはパネルに問い合わせる */
    async forgetReads(headers: Headers) {
      const { teamId } = await requireTeam(auth, headers);
      for (const c of await db.select({ url: pteroConnection.url }).from(pteroConnection).where(eq(pteroConnection.teamId, teamId))) forgetPteroReadsFor(c.url);
      for (const k of statusMemo.keys()) if (k.startsWith(`${teamId}:`)) statusMemo.delete(k);
    },

    async listConnections(headers: Headers) {
      const { teamId } = await requireTeam(auth, headers);
      return db.select({ id: pteroConnection.id, name: pteroConnection.name, url: pteroConnection.url, apiKeyHint: pteroConnection.apiKeyHint, insecure: pteroConnection.insecure })
        .from(pteroConnection).where(eq(pteroConnection.teamId, teamId)).orderBy(asc(pteroConnection.createdAt));
    },

    /** 登録したパネルで操作できるサーバーの一覧(まだ追加していないものを選ぶため) */
    async remoteServers(headers: Headers, connectionId: string) {
      const { teamId } = await requireTeam(auth, headers, { server: ["create"] });
      const { client } = await connectionOf(deps, teamId, connectionId);
      const list = await remote(() => client.servers());
      const added = new Set((await db.select({ r: server.remoteId }).from(server)
        .where(and(eq(server.teamId, teamId), eq(server.pteroConnectionId, connectionId)))).map((x) => x.r));
      return list.map((s) => ({ ...s, added: added.has(s.identifier) }));
    },

    /** パネルのサーバーを、チームのサーバーとして追加する */
    async addServers(headers: Headers, connectionId: string, remoteIds: string[]) {
      const { teamId, user } = await requireTeam(auth, headers, { server: ["create"] });
      const { client } = await connectionOf(deps, teamId, connectionId);
      const available = new Map((await remote(() => client.servers())).map((s) => [s.identifier, s]));
      const picked = [...new Set(remoteIds)].map((r) => available.get(r)).filter((s) => !!s);
      if (picked.length === 0) return { added: 0 };
      const r = await db.transaction(async (tx) => {
        const rows = picked.map((s) => ({ id: randomUUID(), teamId, kind: "ptero", name: s.name || s.identifier, pteroConnectionId: connectionId, remoteId: s.identifier }));
        const inserted = await tx.insert(server).values(rows).onConflictDoNothing().returning({ id: server.id, name: server.name, remoteId: server.remoteId });
        return { added: inserted.length, names: inserted.map((x) => x.name), rows: inserted.map((x) => ({ id: x.id, remoteId: x.remoteId ?? "" })) };
      });
      await detectAdded(client, r.rows);
      if (r.added) await record({ teamId, userId: user.id, kind: "admin", action: "サーバーを追加", target: r.names.join("、") });
      return { added: r.added };
    },

    /**
     * 接続を確かめる(管理者以上): CraftShelf が使う Pterodactyl の操作を、実際のパネルで 1 つずつ試す。
     * 書き込みは、サーバーの一番上に作る隠しフォルダ(.craftshelf-check-…)の中だけで行い、最後に消す
     */
    async checkConnection(headers: Headers, id: string) {
      const { teamId } = await requireTeam(auth, headers, { member: ["update"] });
      const { client } = await connectionOf(deps, teamId, id);
      type Step = { label: string; ok: boolean | null; detail: string };
      const steps: Step[] = [];
      const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
      const step = async (label: string, fn: () => Promise<string>, skip = "") => {
        if (skip) { steps.push({ label, ok: null, detail: skip }); return false; }
        try { steps.push({ label, ok: true, detail: await fn() }); return true; } catch (e) { steps.push({ label, ok: false, detail: msg(e) }); return false; }
      };
      let ident = "";
      let name = "";
      const listed = await step("API キーでサーバーの一覧を読む", async () => {
        const list = await client.servers();
        // 試すのは、このパネルから追加したサーバー(無ければ一覧の最初)
        const [mine] = await db.select({ r: server.remoteId, name: server.name }).from(server)
          .where(and(eq(server.teamId, teamId), eq(server.pteroConnectionId, id))).orderBy(asc(server.createdAt)).limit(1);
        const pick = list.find((s) => s.identifier === mine?.r) ?? list[0];
        if (!pick) throw new Error("このキーで操作できるサーバーがありません");
        ident = pick.identifier;
        name = mine?.r === pick.identifier ? mine.name : pick.name;
        return `${list.length} 台`;
      });
      const none = listed ? "" : "サーバーの一覧を読めなかったので試していません";
      await step("サーバーの状態を読む", async () => STATE_LABELS[(await client.resources(ident)).state] ?? "状態がわかりません", none);
      await step("ポートの割り当てを読む", async () => `${(await client.allocations(ident)).length} 個`, none);
      await step("ファイルの一覧を読む", async () => `一番上に ${(await client.listFiles(ident, "/", true)).length} 個`, none);
      const dir = `.craftshelf-check-${randomBytes(4).toString("hex")}`;
      const file = `${dir}.txt`;
      const text = `CraftShelf ${new Date().toISOString()}\n`;
      const wrote = await step("ファイルを書いて読み直す", async () => {
        await client.writeFile(ident, file, text);
        if ((await client.readFile(ident, file, true)) !== text) throw new Error("書いた中身と違います");
        return "書けました";
      }, none);
      const arc = archiverOf(client);
      const archived = await step("圧縮して、別のフォルダへ移す(設定フォルダの退避)", async () => {
        await arc!.archiveFolder(ident, "", file, `${dir}/sub/check.tar.gz`);
        return "移せました";
      }, !wrote ? "ファイルを書けなかったので試していません" : !arc ? "このサーバーでは使いません" : "");
      await step("展開して元に戻す(設定フォルダの復元)", async () => {
        await client.deleteFiles(ident, "/", [file]);
        await arc!.unarchiveInto(ident, `${dir}/sub`, "check.tar.gz");
        if ((await client.readFile(ident, `${dir}/sub/${file}`, true)) !== text) throw new Error("展開した中身が違います");
        return "戻せました";
      }, archived ? "" : "圧縮できなかったので試していません");
      // 片付け(失敗しても結果は返す。残った隠しフォルダは、次に確かめたときにも消す)
      if (wrote) await client.deleteFiles(ident, "/", [file, dir]).catch(() => {});
      const rl = (client as unknown as { rateLimit?: () => { limit: number; remaining: number } | null }).rateLimit?.() ?? null;
      steps.push({ label: "回数の上限(1 分あたり)", ok: rl ? true : null, detail: rl ? `${rl.limit} 回(残り ${rl.remaining} 回)` : "パネルが知らせていません" });
      return { server: name, steps };
    },

    /** 証明書を確かめるかを変える(管理者以上・自分用の版だけ) */
    async setConnectionInsecure(headers: Headers, id: string, insecure: boolean) {
      const { teamId, user } = await requireTeam(auth, headers, { member: ["update"] });
      if (insecure && !deps.allowPrivate) throw new HttpError(400, "証明書を確かめない設定は、自分用の版だけで使えます");
      const r = await db.update(pteroConnection).set({ insecure }).where(and(eq(pteroConnection.id, id), eq(pteroConnection.teamId, teamId))).returning({ name: pteroConnection.name, url: pteroConnection.url });
      if (r.length === 0) throw new HttpError(404, "接続が見つかりません");
      forgetPteroReadsFor(r[0].url);
      await record({ teamId, userId: user.id, kind: "admin", action: insecure ? "Pterodactyl の証明書を確かめない" : "Pterodactyl の証明書を確かめる", target: r[0].name });
    },

    async removeConnection(headers: Headers, id: string) {
      const { teamId, user } = await requireTeam(auth, headers, { server: ["delete"] });
      const r = await db.delete(pteroConnection).where(and(eq(pteroConnection.id, id), eq(pteroConnection.teamId, teamId))).returning({ name: pteroConnection.name });
      if (r.length === 0) throw new HttpError(404, "接続が見つかりません");
      await record({ teamId, userId: user.id, kind: "admin", action: "Pterodactyl パネルの登録を消す", target: r[0].name });
    },

    async listServers(headers: Headers) {
      const who = await requireTeam(auth, headers);
      const scope = await serverScope(deps, who);
      const rows = await db.select({ id: server.id, name: server.name, kind: server.kind, connection: pteroConnection.name, platform: serverProfile.platform, mcVersion: serverProfile.mcVersion })
        .from(server).leftJoin(pteroConnection, eq(server.pteroConnectionId, pteroConnection.id)).leftJoin(serverProfile, eq(serverProfile.serverId, server.id))
        .where(eq(server.teamId, who.teamId)).orderBy(asc(server.createdAt));
      return rows.filter((r) => !scope || scope.has(r.id)).map((r) => (r.kind === "local" ? { ...r, connection: "フォルダ" } : r.kind === "agent" ? { ...r, connection: "エージェント" } : r));
    },

    /** サーバーの割り当て(管理者以上): 閲覧者・編集者ごとに、すべてのサーバーを使えるか・使えるサーバー */
    async assignments(headers: Headers) {
      const { teamId } = await requireTeam(auth, headers, { member: ["update"] });
      const servers = await db.select({ id: server.id, name: server.name }).from(server).where(eq(server.teamId, teamId)).orderBy(asc(server.name));
      const members = await db.select({ userId: member.userId, role: member.role, name: userTable.name }).from(member)
        .innerJoin(userTable, eq(member.userId, userTable.id)).where(eq(member.organizationId, teamId)).orderBy(asc(userTable.name));
      const limited = new Set((await db.select({ u: memberServerLimit.userId }).from(memberServerLimit).where(eq(memberServerLimit.teamId, teamId))).map((r) => r.u));
      const given = await db.select().from(memberServer).where(eq(memberServer.teamId, teamId));
      return {
        servers,
        members: members.filter((m) => !m.role.split(",").some((r) => r === "owner" || r === "admin")).map((m) => ({
          userId: m.userId, name: m.name, role: m.role, limited: limited.has(m.userId), serverIds: given.filter((g) => g.userId === m.userId).map((g) => g.serverId),
        })),
      };
    },

    /** 割り当てを決める(管理者以上)。limited が false なら、すべてのサーバーを使える */
    async setAssignment(headers: Headers, userId: string, limited: boolean, serverIds: string[]) {
      const { teamId, user: me } = await requireTeam(auth, headers, { member: ["update"] });
      const [m] = await db.select({ role: member.role, name: userTable.name }).from(member).innerJoin(userTable, eq(member.userId, userTable.id))
        .where(and(eq(member.organizationId, teamId), eq(member.userId, userId)));
      if (!m) throw new HttpError(404, "メンバーが見つかりません");
      if (m.role.split(",").some((r) => r === "owner" || r === "admin")) throw new HttpError(400, "管理者とオーナーは、いつでもすべてのサーバーを使えます");
      const mine = new Set((await db.select({ id: server.id }).from(server).where(eq(server.teamId, teamId))).map((r) => r.id));
      const ids = [...new Set(serverIds)].filter((id) => mine.has(id));
      await db.transaction(async (tx) => {
        await tx.delete(memberServer).where(and(eq(memberServer.teamId, teamId), eq(memberServer.userId, userId)));
        await tx.delete(memberServerLimit).where(and(eq(memberServerLimit.teamId, teamId), eq(memberServerLimit.userId, userId)));
        if (!limited) return;
        await tx.insert(memberServerLimit).values({ teamId, userId });
        if (ids.length) await tx.insert(memberServer).values(ids.map((serverId) => ({ teamId, userId, serverId })));
      });
      await record({ teamId, userId: me.id, kind: "admin", action: "サーバーの割り当て", target: m.name, detail: limited ? `割り当てたサーバー ${ids.length} 台` : "すべてのサーバー" });
    },

    /** フォルダのサーバーを使えるか(自分用の版だけ) */
    localEnabled: () => !!deps.local,

    /** パネルから見えるフォルダをたどる(フォルダと jar だけ。管理者以上・自分用の版だけ) */
    async browseHost(headers: Headers, path: string) {
      await requireTeam(auth, headers, { server: ["create"], ...HOST_ADMIN });
      if (!deps.local) throw new HttpError(400, "フォルダのサーバーは、自分で動かす CraftShelf だけで使えます");
      const p = resolve(String(path || "/"));
      if (!isAbsolute(p)) throw new HttpError(400, "フォルダの場所が正しくありません");
      let list;
      try {
        list = readdirSync(p, { withFileTypes: true });
      } catch {
        throw new HttpError(400, "このフォルダは開けません");
      }
      const entries = list.filter((d) => !d.name.startsWith(".") && (d.isDirectory() || (d.isFile() && d.name.toLowerCase().endsWith(".jar"))))
        .map((d) => ({ name: d.name, isDir: d.isDirectory() })).sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name)).slice(0, 500);
      return { path: p, parent: dirname(p) === p ? null : dirname(p), entries };
    },

    /** フォルダのサーバーを追加する(管理者以上・自分用の版だけ)。jar の名前から種類とバージョンを決める */
    async addLocal(headers: Headers, input: { rootDir: string; name: string; jar?: string }) {
      const { teamId, user } = await requireTeam(auth, headers, { server: ["create"], ...HOST_ADMIN });
      if (!deps.local) throw new HttpError(400, "フォルダのサーバーは、自分で動かす CraftShelf だけで使えます");
      let root: string;
      try {
        root = checkRoot(input.rootDir, deps.local.dataDir);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      const dup = await db.select({ id: localServer.serverId }).from(localServer).innerJoin(server, eq(localServer.serverId, server.id))
        .where(and(eq(server.teamId, teamId), eq(localServer.rootDir, root)));
      if (dup.length) throw new HttpError(400, "このフォルダのサーバーは、もう追加しています");
      const jars = input.jar ? [basename(input.jar)] : readdirSync(root).filter((f) => f.toLowerCase().endsWith(".jar"));
      const found = jars.map(detectFromJar).find((d) => d.platform) ?? { platform: null, mcVersion: null };
      const id = randomUUID();
      const name = String(input.name ?? "").trim().slice(0, 60) || basename(root);
      await db.transaction(async (tx) => {
        await tx.insert(server).values({ id, teamId, kind: "local", name });
        await tx.insert(localServer).values({ serverId: id, rootDir: root });
        if (found.platform) await tx.insert(serverProfile).values({ serverId: id, platform: found.platform, mcVersion: found.mcVersion });
      });
      await record({ teamId, userId: user.id, kind: "admin", action: "フォルダのサーバーを追加", target: name, detail: root });
      return { id, profile: found };
    },

    /** フォルダのサーバーの場所を変える(サーバーのフォルダを移したとき。管理者以上だけ。入れたものの記録はそのまま) */
    async moveLocal(headers: Headers, id: string, rootDir: string) {
      const who = await requireTeam(auth, headers, { server: ["update"], ...HOST_ADMIN });
      if (!deps.local) throw new HttpError(400, "フォルダのサーバーは、自分で動かす CraftShelf だけで使えます");
      await needServerAccess(deps, who, id);
      const [l] = await db.select({ name: server.name, rootDir: localServer.rootDir }).from(localServer).innerJoin(server, eq(localServer.serverId, server.id))
        .where(and(eq(server.id, id), eq(server.teamId, who.teamId)));
      if (!l) throw new HttpError(404, "フォルダのサーバーが見つかりません");
      let root: string;
      try {
        root = checkRoot(rootDir, deps.local.dataDir);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      if (root === l.rootDir) return { rootDir: root };
      const dup = await db.select({ id: localServer.serverId }).from(localServer).innerJoin(server, eq(localServer.serverId, server.id))
        .where(and(eq(server.teamId, who.teamId), eq(localServer.rootDir, root)));
      if (dup.length) throw new HttpError(400, "このフォルダのサーバーは、もう追加しています");
      await db.update(localServer).set({ rootDir: root, updatedAt: new Date() }).where(eq(localServer.serverId, id));
      statusMemo.delete(`${who.teamId}:${id}`);
      await record({ teamId: who.teamId, userId: who.user.id, kind: "admin", action: "フォルダのサーバーの場所を変える", target: l.name, detail: `${l.rootDir} → ${root}` });
      return { rootDir: root };
    },

    /** フォルダのサーバーの起動・停止・RCON の設定(パスワードは返さない。管理者以上だけ) */
    async localSettings(headers: Headers, id: string) {
      const who = await requireTeam(auth, headers, { server: ["update"], ...HOST_ADMIN });
      const { teamId } = who;
      await needServerAccess(deps, who, id);
      const [l] = await db.select().from(localServer).innerJoin(server, eq(localServer.serverId, server.id)).where(and(eq(server.id, id), eq(server.teamId, teamId)));
      if (!l) throw new HttpError(404, "フォルダのサーバーが見つかりません");
      const x = l.local_server;
      return { rootDir: x.rootDir, control: x.control, startCmd: x.startCmd, stopCmd: x.stopCmd, container: x.container, rconPort: x.rconPort, hasRconPassword: !!x.rconPasswordSealed };
    },

    /** 起動・停止・RCON を設定する(パネルの PC でコマンドを実行するので、管理者以上だけ)。rconPassword は undefined なら変えない */
    async setLocalSettings(headers: Headers, id: string, input: { control: string; startCmd: string; stopCmd: string; container: string; rconPort: number | null; rconPassword?: string }) {
      const who = await requireTeam(auth, headers, { server: ["update"], ...HOST_ADMIN });
      const { teamId, user } = who;
      await needServerAccess(deps, who, id);
      const [l] = await db.select({ name: server.name }).from(localServer).innerJoin(server, eq(localServer.serverId, server.id)).where(and(eq(server.id, id), eq(server.teamId, teamId)));
      if (!l) throw new HttpError(404, "フォルダのサーバーが見つかりません");
      if (!(CONTROLS as readonly string[]).includes(input.control)) throw new HttpError(400, "起動・停止の方法を選んでください");
      const container = oneLine(input.container, 128, "コンテナの名前");
      if (container && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(container)) throw new HttpError(400, "コンテナの名前が正しくありません");
      if (input.rconPort !== null && !(Number.isInteger(input.rconPort) && input.rconPort > 0 && input.rconPort <= 65535)) throw new HttpError(400, "RCON のポートは 1〜65535 の番号にしてください");
      const set = {
        control: input.control, startCmd: oneLine(input.startCmd, 500, "起動のコマンド"), stopCmd: oneLine(input.stopCmd, 500, "停止のコマンド"), container, rconPort: input.rconPort,
        ...(input.rconPassword === undefined ? {} : { rconPasswordSealed: input.rconPassword ? seal(secret, oneLine(input.rconPassword, 200, "RCON のパスワード"), rconContext(id)) : "" }),
        updatedAt: new Date(),
      };
      await db.update(localServer).set(set).where(eq(localServer.serverId, id));
      await record({ teamId, userId: user.id, kind: "admin", action: "起動・停止の設定を変える", target: l.name,
        detail: { none: "設定しない", command: "コマンド", docker: `Docker(${container})` }[input.control] });
    },

    /** 検証用サーバーから構成を反映する先を覚える(v02 の stage_targets。チームのほかのサーバーだけ) */
    async setStageTargets(headers: Headers, id: string, targets: string[]) {
      const who = await requireTeam(auth, headers, { server: ["update"] });
      await needServerAccess(deps, who, id);
      const team = new Set((await db.select({ id: server.id }).from(server).where(eq(server.teamId, who.teamId))).map((s) => s.id));
      if (!team.has(id)) throw new HttpError(404, "サーバーが見つかりません");
      const list = [...new Set(targets)].filter((t) => t !== id && team.has(t)).sort();
      await db.update(server).set({ stageTargets: JSON.stringify(list) }).where(eq(server.id, id));
      return { targets: list };
    },

    /** 人数・バージョンを問い合わせるアドレスを決める(空なら自動。「host」か「host:port」) */
    async setPingAddress(headers: Headers, id: string, address: string) {
      const who = await requireTeam(auth, headers, { server: ["update"] });
      await needServerAccess(deps, who, id);
      const a = address.trim();
      if (a && !parseAddress(a)) throw new HttpError(400, "アドレスは mc.example.com か mc.example.com:25565 のように入力してください");
      const r = await db.update(server).set({ pingAddress: a }).where(and(eq(server.id, id), eq(server.teamId, who.teamId))).returning({ name: server.name });
      if (r.length === 0) throw new HttpError(404, "サーバーが見つかりません");
      statusMemo.delete(`${who.teamId}:${id}`);
      await record({ teamId: who.teamId, userId: who.user.id, kind: "admin", action: "問い合わせのアドレスを変える", target: r[0].name, detail: a || "自動" });
    },

    /** 保存した RCON の設定で list を送り、返事を返す(「RCON を試す」。つながらなければ理由の 502) */
    async testRcon(headers: Headers, id: string) {
      const who = await requireTeam(auth, headers, { server: ["update"], ...HOST_ADMIN });
      await needServerAccess(deps, who, id);
      const target = await serverOf(deps, who, id);
      if (target.row.kind !== "local") throw new HttpError(400, "RCON を試せるのは、フォルダのサーバーだけです");
      const reply: unknown = await remote(() => target.client.command(target.remoteId, "list"));
      return { reply: String(reply ?? "").replace(/§./g, "").slice(0, 2000) };
    },

    /** 動いているか・CPU・メモリと、Minecraft のサーバーの人数・名前の一部・応答の速さ(ping。つながらなければ null)。5 秒のあいだは前の結果を返す */
    async status(headers: Headers, id: string) {
      const who = await requireTeam(auth, headers);
      await needServerAccess(deps, who, id);
      return remembered(who.teamId, id);
    },

    /**
     * 権限のあるサーバー(ids で絞れる)の状態を 1 回でまとめて返す(id → 状態。つながらなかったサーバーは、理由の文)。
     * 外への問い合わせは同時に 8 つまで。同じサーバーは 5 秒覚える(画面・人が重なっても重ねて問い合わせない)
     */
    async statuses(headers: Headers, ids?: string[]) {
      const who = await requireTeam(auth, headers);
      const scope = await serverScope(deps, who);
      const want = ids && new Set(ids);
      const rows = await db.select({ id: server.id }).from(server).where(eq(server.teamId, who.teamId));
      const mine = rows.map((r) => r.id).filter((x) => (!scope || scope.has(x)) && (!want || want.has(x)));
      const out: Record<string, Status | string> = {};
      let next = 0;
      const worker = async () => {
        for (let id = mine[next++]; id; id = mine[next++]) {
          out[id] = await remembered(who.teamId, id).catch((e) => (e instanceof HttpError ? e.message : "状態を読めませんでした"));
        }
      };
      await Promise.all(Array.from({ length: Math.min(STATUS_PARALLEL, mine.length) }, worker));
      return out;
    },

    async power(headers: Headers, id: string, signal: PowerSignal) {
      if (!POWER_SIGNALS.includes(signal)) throw new HttpError(400, "不正な操作です");
      const who = await requireTeam(auth, headers, { server: ["control"] });
      const { teamId, user } = who;
      const { row, client, remoteId } = await serverOf(deps, who, id);
      statusMemo.delete(`${teamId}:${id}`); // 操作の前後で状態が変わる(続けて読む画面には、取り直した結果を返す)
      // Wings は電源の操作を 1 台に 1 つずつしか受け付けない。止めている途中に起動・再起動を送ると、受け付けた(204)と返したうえで
      // コンソールに「another power action is currently being processed」とだけ出して何もしないので、先に断って理由を出す(強制停止は通す。Pterodactyl のサーバーだけ)
      if ((signal === "start" || signal === "restart") && row.kind === "ptero") {
        const st = await client.resources(remoteId).then((r) => r.state, () => "");
        if (st === "stopping") throw new HttpError(409, "サーバーを止めている途中です。止まってから、もう一度押してください(止まらないときは「強制停止」)");
      }
      await remote(() => client.power(remoteId, signal));
      await record({ teamId, userId: user.id, kind: "power", action: POWER_LABEL[signal], target: row.name });
    },

    /** サーバーの名前を変える(このアプリの中の名前だけ。Pterodactyl・フォルダの名前は変えない) */
    async renameServer(headers: Headers, id: string, name: string) {
      const who = await requireTeam(auth, headers, { server: ["update"] });
      await needServerAccess(deps, who, id);
      const n = name.trim().slice(0, 60);
      if (!n) throw new HttpError(400, "名前を入力してください");
      const [old] = await db.select({ name: server.name }).from(server).where(and(eq(server.id, id), eq(server.teamId, who.teamId)));
      if (!old) throw new HttpError(404, "サーバーが見つかりません");
      await db.update(server).set({ name: n }).where(and(eq(server.id, id), eq(server.teamId, who.teamId)));
      await record({ teamId: who.teamId, userId: who.user.id, kind: "admin", action: "サーバーの名前を変える", target: `${old.name} → ${n}` });
    },

    async removeServer(headers: Headers, id: string) {
      const who = await requireTeam(auth, headers, { server: ["delete"] });
      const { teamId, user } = who;
      await needServerAccess(deps, who, id);
      const r = await db.delete(server).where(and(eq(server.id, id), eq(server.teamId, teamId))).returning({ name: server.name });
      if (r.length === 0) throw new HttpError(404, "サーバーが見つかりません");
      statusMemo.delete(`${teamId}:${id}`);
      await record({ teamId, userId: user.id, kind: "admin", action: "サーバーを外す", target: r[0].name });
    },
  };
}

export type ServerService = ReturnType<typeof serverService>;
