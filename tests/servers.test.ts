// サーバーと Pterodactyl の接続の通しテスト(Pterodactyl は偽物の応答で代わりをする)
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pteroConnection, server } from "~/server/db/schema";
import { HttpError } from "~/server/guard";
import type { FetchLike } from "~/server/net";
import { forgetPteroReadsFor } from "~/server/ptero";
import { SERVER_LIMITS, serverService } from "~/server/servers";
import { setup } from "./helpers";

const KEY = "ptlc_0123456789abcdefghij";
const SECRET = "test-secret-0123456789-0123456789-abcd";

// 偽の Pterodactyl パネル: KEY のときだけ答え、電源の操作を記録する
const powered: { ident: string; signal: string }[] = [];
const fakePtero: FetchLike = async (url, init) => {
  const u = new URL(url);
  if (u.origin !== "https://panel.example.com") throw new Error("想定外の接続先");
  if ((init?.headers as Record<string, string>)?.Authorization !== `Bearer ${KEY}`) return new Response("{}", { status: 401 });
  if (u.pathname === "/api/client") {
    return Response.json({
      data: [
        { attributes: { identifier: "abcd1234", name: "サバイバル", node: "node-1" } },
        { attributes: { identifier: "efgh5678", name: "クリエイティブ", node: "node-1" } },
        { attributes: { identifier: "../../evil", name: "変な ID" } },
      ],
      meta: { pagination: { total_pages: 1 } },
    });
  }
  const m = u.pathname.match(/^\/api\/client\/servers\/([a-z0-9-]+)\/(resources|power)$/);
  if (m?.[2] === "resources") return Response.json({ attributes: { current_state: "running", resources: { memory_bytes: 2 ** 31 } } });
  if (m?.[2] === "power" && init?.method === "POST") {
    powered.push({ ident: m[1], signal: JSON.parse(String(init.body)).signal });
    return new Response(null, { status: 204 });
  }
  return new Response("{}", { status: 404 });
};

let t: Awaited<ReturnType<typeof setup>>;
let svc: ReturnType<typeof serverService>;
beforeAll(async () => {
  t = await setup();
  svc = serverService({ db: t.db, auth: t.auth, secret: SECRET, fetch: fakePtero });
});

const code = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof HttpError ? e.status : (console.error(e), 500)));

describe("Pterodactyl パネル", () => {
  let owner: Headers;
  let viewer: Headers;
  let outsider: Headers;
  let connectionId: string;
  let serverId: string;

  it("オーナーがパネルを登録できる。キーは暗号化して保存される", async () => {
    owner = t.headers(await t.signUp("オーナー", "owner@example.com"));
    const r = await svc.addConnection(owner, { name: "ホスティング", url: "panel.example.com/", apiKey: KEY });
    connectionId = r.id;
    expect(r.servers.map((s) => s.identifier)).toEqual(["abcd1234", "efgh5678"]); // 変な ID は捨てる
    const [row] = await t.db.select().from(pteroConnection);
    expect(row.url).toBe("https://panel.example.com");
    expect(row.apiKeySealed).not.toContain(KEY);
    expect(row.apiKeyHint).toBe("…ghij");
    expect(JSON.stringify(await svc.listConnections(owner))).not.toContain(KEY);
  });

  it("キーの形・LAN の中の URL・効かないキーは断る", async () => {
    expect(await code(svc.addConnection(owner, { name: "", url: "panel.example.com", apiKey: "abc" }))).toBe(400);
    expect(await code(svc.addConnection(owner, { name: "", url: "https://192.168.1.5", apiKey: KEY }))).toBe(400);
    expect(await code(svc.addConnection(owner, { name: "", url: "panel.example.com", apiKey: "ptlc_wrongwrongwrong" }))).toBe(502);
  });

  it("パネルのサーバーを追加して、状態を見て、起動と停止ができる", async () => {
    const remote = await svc.remoteServers(owner, connectionId);
    expect(remote.every((s) => !s.added)).toBe(true);
    expect((await svc.addServers(owner, connectionId, ["abcd1234", "abcd1234", "not-on-panel"])).added).toBe(1);
    expect((await svc.remoteServers(owner, connectionId)).find((s) => s.identifier === "abcd1234")?.added).toBe(true);

    const list = await svc.listServers(owner);
    expect(list).toHaveLength(1);
    serverId = list[0].id;
    expect((await svc.status(owner, serverId)).state).toBe("running");
    await svc.power(owner, serverId, "restart");
    expect(powered.at(-1)).toEqual({ ident: "abcd1234", signal: "restart" });
  });

  it("閲覧者は見られるが、起動・停止・登録はできない", async () => {
    const inv = await t.call("/organization/invite-member", { email: "viewer@example.com", role: "viewer" }, owner.get("cookie")!);
    const { id, organizationId } = await inv.json();
    const cookie = await t.signUp("閲覧者", "viewer@example.com");
    await t.call("/organization/accept-invitation", { invitationId: id }, cookie);
    await t.call("/organization/set-active", { organizationId }, cookie);
    viewer = t.headers(cookie);

    expect(await svc.listServers(viewer)).toHaveLength(1);
    expect(await code(svc.status(viewer, serverId))).toBe(200);
    const before = powered.length;
    expect(await code(svc.power(viewer, serverId, "stop"))).toBe(403);
    expect(powered.length).toBe(before);
    expect(await code(svc.addConnection(viewer, { name: "", url: "panel.example.com", apiKey: KEY }))).toBe(403);
    expect(await code(svc.remoteServers(viewer, connectionId))).toBe(403);
    expect(await code(svc.removeServer(viewer, serverId))).toBe(403);
  });

  it("別のチームの人には、サーバーも接続も見えない", async () => {
    outsider = t.headers(await t.signUp("部外者", "outsider@example.com"));
    expect(await svc.listServers(outsider)).toHaveLength(0);
    expect(await svc.listConnections(outsider)).toHaveLength(0);
    // 部外者は自分のチームのオーナーなので権限はあるが、ID を知っていても別のチームのものは 404
    expect(await code(svc.status(outsider, serverId))).toBe(404);
    expect(await code(svc.power(outsider, serverId, "stop"))).toBe(404);
    expect(await code(svc.removeServer(outsider, serverId))).toBe(404);
    expect(await code(svc.remoteServers(outsider, connectionId))).toBe(404);
    expect(await code(svc.addServers(outsider, connectionId, ["efgh5678"]))).toBe(404);
    expect(await code(svc.removeConnection(outsider, connectionId))).toBe(404);
  });

  it("名前を変えられる(このアプリの中だけ)。閲覧者・別のチームの人は変えられない", async () => {
    expect(await code(svc.renameServer(viewer, serverId, "x"))).toBe(403);
    expect(await code(svc.renameServer(outsider, serverId, "x"))).toBe(404);
    expect(await code(svc.renameServer(owner, serverId, "   "))).toBe(400);
    await svc.renameServer(owner, serverId, "  ロビー  ");
    expect((await svc.listServers(owner)).find((s) => s.id === serverId)?.name).toBe("ロビー");
  });

  it("検証用サーバーの反映先を覚える(チームのほかのサーバーだけ。自分・知らない ID は捨てる)", async () => {
    expect(await code(svc.setStageTargets(viewer, serverId, []))).toBe(403);
    expect(await code(svc.setStageTargets(outsider, serverId, []))).toBe(404);
    expect(await svc.setStageTargets(owner, serverId, [serverId, "nope"])).toEqual({ targets: [] });
  });

  it("問い合わせのアドレスを決められる(空なら自動)。読めないアドレスは断る", async () => {
    expect(await code(svc.setPingAddress(viewer, serverId, "mc.example.com"))).toBe(403);
    expect(await code(svc.setPingAddress(outsider, serverId, "mc.example.com"))).toBe(404);
    expect(await code(svc.setPingAddress(owner, serverId, "http://x"))).toBe(400);
    await svc.setPingAddress(owner, serverId, "mc.example.com:25570");
    const [row] = await t.db.select({ a: server.pingAddress }).from(server).where(eq(server.id, serverId));
    expect(row.a).toBe("mc.example.com:25570");
    await svc.setPingAddress(owner, serverId, "");
  });

  it("パネルの登録を消すと、そこから追加したサーバーも外れる", async () => {
    await svc.removeConnection(owner, connectionId);
    expect(await svc.listServers(owner)).toHaveLength(0);
  });
});

describe("サーバーの台数に上限は無い", () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ attributes: { identifier: `s${String(i).padStart(3, "0")}`, name: `サーバー ${i + 1}` } }));
  const fakeMany: FetchLike = async (url, init) => {
    const u = new URL(url);
    if ((init?.headers as Record<string, string>)?.Authorization !== `Bearer ${KEY}`) return new Response("{}", { status: 401 });
    if (u.pathname === "/api/client") return Response.json({ data: many, meta: { pagination: { total_pages: 1 } } });
    return new Response("{}", { status: 404 });
  };

  it("20 台を超えても、まとめて足せる(足りない分だけ断る、ということはしない)。パネルの登録の上限(5 つ)は変わらない", async () => {
    const svc2 = serverService({ db: t.db, auth: t.auth, secret: SECRET, fetch: fakeMany });
    const owner = t.headers(await t.signUp("大量", "many@example.com"));
    const c = await svc2.addConnection(owner, { name: "多い", url: "panel.example.com", apiKey: KEY });
    expect(await svc2.addServers(owner, c.id, many.map((m) => m.attributes.identifier))).toMatchObject({ added: 45 });
    expect(await svc2.listServers(owner)).toHaveLength(45);
    expect(SERVER_LIMITS).toEqual({ connectionsPerTeam: 5 });
  });
});

describe("証明書を確かめない(自己署名の証明書)", () => {
  it("自分用の版だけ、その設定のパネルを証明書を確かめない fetch でつなぐ。サービス版は設定させない", async () => {
    const used: string[] = [];
    const via = (name: string): FetchLike => async (url, init) => { used.push(name); return fakePtero(url, init); };
    const self = serverService({ db: t.db, auth: t.auth, secret: SECRET, fetch: via("verified"), insecureFetch: via("insecure"), allowPrivate: true });
    const h = t.headers(await t.signUp("自分用", "insecure@example.com"));
    const r = await self.addConnection(h, { name: "自己署名", url: "panel.example.com", apiKey: KEY, insecure: true });
    expect(used).toEqual(["insecure"]);
    expect((await self.listConnections(h))[0]).toMatchObject({ id: r.id, insecure: true });
    used.length = 0;
    forgetPteroReadsFor("https://panel.example.com"); // 読んだ結果の覚えを捨てて、つなぎ直させる
    await self.remoteServers(h, r.id);
    expect(used).toEqual(["insecure"]);
    // 戻すと確かめる
    await self.setConnectionInsecure(h, r.id, false);
    used.length = 0;
    forgetPteroReadsFor("https://panel.example.com"); // 読んだ結果の覚えを捨てて、つなぎ直させる
    await self.remoteServers(h, r.id);
    expect(used).toEqual(["verified"]);

    // サービス版(allowPrivate なし): 設定しても確かめる・あとから変えることもできない
    const svcMode = serverService({ db: t.db, auth: t.auth, secret: SECRET, fetch: via("verified"), insecureFetch: via("insecure") });
    const h2 = t.headers(await t.signUp("サービス", "insecure-svc@example.com"));
    used.length = 0;
    forgetPteroReadsFor("https://panel.example.com");
    const r2 = await svcMode.addConnection(h2, { name: "公開", url: "panel.example.com", apiKey: KEY, insecure: true });
    expect(used).toEqual(["verified"]);
    expect((await svcMode.listConnections(h2))[0].insecure).toBe(false);
    expect(await code(svcMode.setConnectionInsecure(h2, r2.id, true))).toBe(400);
  });
});
