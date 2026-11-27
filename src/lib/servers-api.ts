// 画面から呼ぶサーバーの処理(中身は src/server/servers.ts。権限の確認もそちらで行う)
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { shared } from "./shared";

const svc = async () => (await import("~/server/instance")).servers;
const headers = () => getRequest().headers;
const id = z.object({ id: z.string().min(1).max(64) });

export const serverAssignments = createServerFn({ method: "GET" }).handler(async () => (await svc()).assignments(headers()));

export const setServerAssignment = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.string().min(1).max(64), limited: z.boolean(), serverIds: z.array(z.string().min(1).max(64)).max(200) }))
  .handler(async ({ data }) => (await svc()).setAssignment(headers(), data.userId, data.limited, data.serverIds));

export const listServers = createServerFn({ method: "GET" }).handler(async () => (await svc()).listServers(headers()));

/** サーバーの一覧を、数秒のあいだ共有して読む(枠と各画面の読み込みが重なっても 1 回。変更・「読み直す」で取り直す。src/lib/shared.ts) */
export const sharedServers = () => shared("servers", () => listServers(), 3000);

/** フォルダのサーバーを使えるか(このプロセスでは変わらないので、枠と各画面で 1 回だけ読む) */
export const sharedLocalEnabled = () => shared("local-enabled", () => localEnabled(), 300_000);

/** 「読み直す」: パネルへの問い合わせの覚えを捨てる(src/server/ptero.ts の READ_TTL) */
export const forgetServerReads = createServerFn({ method: "POST" }).handler(async () => (await svc()).forgetReads(headers()));

export const listConnections = createServerFn({ method: "GET" }).handler(async () => (await svc()).listConnections(headers()));

export const serverStatus = createServerFn({ method: "GET" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).status(headers(), data.id));

/** 権限のあるサーバー(ids で絞れる)の状態を 1 回でまとめて取る(id → 状態。つながらないものは理由の文)。取る場所は src/lib/server-status.ts の 1 か所 */
export const serverStatuses = createServerFn({ method: "GET" })
  .validator(z.object({ ids: z.array(z.string().min(1).max(64)).max(200).optional() }))
  .handler(async ({ data }) => (await svc()).statuses(headers(), data.ids));

export const powerServer = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), signal: z.enum(["start", "stop", "restart", "kill"]) }))
  .handler(async ({ data }) => (await svc()).power(headers(), data.id, data.signal));

export const moveLocalServer = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), rootDir: z.string().min(1).max(1000) }))
  .handler(async ({ data }) => (await svc()).moveLocal(headers(), data.id, data.rootDir));

export const setStageTargets = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), targets: z.array(z.string().max(64)).max(200) }))
  .handler(async ({ data }) => (await svc()).setStageTargets(headers(), data.id, data.targets));

export const setPingAddress = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), address: z.string().max(300) }))
  .handler(async ({ data }) => (await svc()).setPingAddress(headers(), data.id, data.address));

export const testRcon = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).testRcon(headers(), data.id));

export const renameServer = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), name: z.string().max(100) }))
  .handler(async ({ data }) => (await svc()).renameServer(headers(), data.id, data.name));

export const removeServer = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).removeServer(headers(), data.id));

export const addConnection = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().max(60), url: z.string().min(1).max(300), apiKey: z.string().min(1).max(200), insecure: z.boolean().optional() }))
  .handler(async ({ data }) => (await svc()).addConnection(headers(), data));

export const setConnectionInsecure = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), insecure: z.boolean() }))
  .handler(async ({ data }) => (await svc()).setConnectionInsecure(headers(), data.id, data.insecure));

export const removeConnection = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).removeConnection(headers(), data.id));

export const checkConnection = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).checkConnection(headers(), data.id));

export const remoteServers = createServerFn({ method: "GET" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).remoteServers(headers(), data.id));

export const addServers = createServerFn({ method: "POST" })
  .validator(z.object({ connectionId: z.string().min(1).max(64), remoteIds: z.array(z.string().max(64)).max(100) }))
  .handler(async ({ data }) => (await svc()).addServers(headers(), data.connectionId, data.remoteIds));

export const localEnabled = createServerFn({ method: "GET" }).handler(async () => (await svc()).localEnabled());

export const browseHost = createServerFn({ method: "GET" })
  .validator(z.object({ path: z.string().max(1000) }))
  .handler(async ({ data }) => (await svc()).browseHost(headers(), data.path));

export const addLocalServer = createServerFn({ method: "POST" })
  .validator(z.object({ rootDir: z.string().min(1).max(1000), name: z.string().max(100), jar: z.string().max(300).optional() }))
  .handler(async ({ data }) => (await svc()).addLocal(headers(), data));

export const localSettings = createServerFn({ method: "GET" })
  .validator(id)
  .handler(async ({ data }) => (await svc()).localSettings(headers(), data.id));

export const setLocalSettings = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64), control: z.string().max(10), startCmd: z.string().max(600), stopCmd: z.string().max(600),
    container: z.string().max(200), rconPort: z.number().int().nullable(), rconPassword: z.string().max(300).optional() }))
  .handler(async ({ data }) => (await svc()).setLocalSettings(headers(), data.id, data));
