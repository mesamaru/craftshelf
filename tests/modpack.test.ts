// Modpack からライブラリとセットを作る(Modrinth は偽物の応答で代わりをする)
import { beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "~/server/guard";
import { libraryService } from "~/server/library";
import { modpackService } from "~/server/modpack";
import type { FetchLike } from "~/server/net";
import { setService } from "~/server/sets";
import { setup } from "./helpers";
import { makeZip } from "./zip";

const SECRET = "test-secret-0123456789-0123456789-abcd";
const fake: FetchLike = async (url, init) => {
  const u = new URL(url);
  if (u.host !== "api.modrinth.com") throw new Error("想定外の接続先: " + url);
  if (u.pathname === "/v2/version_files") {
    const { hashes } = JSON.parse(String(init!.body));
    return Response.json(Object.fromEntries((hashes as string[]).filter((h) => h === "a".repeat(40)).map((h) => [h, { id: "VERSIONA", project_id: "SODIUMAA", version_number: "0.6" }])));
  }
  if (u.pathname === "/v2/projects") return Response.json([{ id: "SODIUMAA", title: "Sodium", slug: "sodium", icon_url: "" }]);
  return Response.json({}, { status: 404 });
};
const mrpack = makeZip({
  "modrinth.index.json": JSON.stringify({
    formatVersion: 1, game: "minecraft", name: "My Pack", versionId: "1.0",
    files: [
      { path: "mods/sodium.jar", hashes: { sha1: "a".repeat(40) }, env: { client: "required", server: "required" } },
      { path: "mods/unknown.jar", hashes: { sha1: "b".repeat(40) } },
      { path: "mods/menu.jar", hashes: { sha1: "c".repeat(40) }, env: { client: "required", server: "unsupported" } },
      { path: "resourcepacks/x.zip", hashes: { sha1: "d".repeat(40) } },
    ],
  }),
});

let t: Awaited<ReturnType<typeof setup>>;
let packs: ReturnType<typeof modpackService>;
let owner: Headers;
const code = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof HttpError ? e.status : (console.error(e), 500)));

beforeAll(async () => {
  t = await setup();
  packs = modpackService({ db: t.db, auth: t.auth, secret: SECRET, fetch: fake });
  owner = t.headers(await t.signUp("オーナー", "owner@example.com"));
});

describe("Modpack", () => {
  it(".mrpack の Mod を Modrinth で探してライブラリに載せ、同じ名前のセットを作る。サーバーで動かないものは飛ばす", async () => {
    const r = await packs.import(owner, "pack.mrpack", mrpack);
    expect(r).toMatchObject({ name: "My Pack 1.0", added: 1, missing: ["unknown.jar"], skipped: 1 });
    const deps = { db: t.db, auth: t.auth, secret: SECRET, fetch: fake };
    expect((await libraryService(deps).catalog(owner)).items.map((i) => [i.title, i.projectType, i.source])).toEqual([["Sodium", "mod", "modrinth"]]);
    const sets = await setService(deps).list(owner);
    expect(sets.map((s) => [s.name, s.items.map((i) => i.title)])).toEqual([["My Pack 1.0", ["Sodium"]]]);
  });

  it("「セットを作らない」ならライブラリに載せるだけ。「クライアント専用も」なら飛ばさない", async () => {
    const deps = { db: t.db, auth: t.auth, secret: SECRET, fetch: fake };
    const before = (await setService(deps).list(owner)).length;
    const r = await packs.import(owner, "pack.mrpack", mrpack, undefined, { noSet: true, client: true });
    expect(r).toMatchObject({ setId: null, added: 1, skipped: 0, missing: ["unknown.jar", "menu.jar"] });
    expect((await setService(deps).list(owner)).length).toBe(before);
  });

  it("CurseForge の Modpack は API キーが要る。Modpack でないファイルは断る", async () => {
    const cf = makeZip({ "manifest.json": JSON.stringify({ name: "CF", version: "1", files: [{ projectID: 238222, fileID: 1 }] }) });
    expect(await code(packs.import(owner, "cf.zip", cf))).toBe(400);
    expect(await code(packs.import(owner, "x.zip", makeZip({ "readme.txt": "x" })))).toBe(400);
    expect(await code(packs.import(owner, "x.zip", new TextEncoder().encode("not zip")))).toBe(400);
  });
});

describe("Modpack の設定ファイル(overrides)", () => {
  it("選んだサーバーに、テキストの設定ファイルだけを書き込む(server-overrides を優先。上書きした前の中身は履歴に残す)", async () => {
    const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { serverService } = await import("~/server/servers");
    const { fileService } = await import("~/server/files");
    const dataDir = mkdtempSync(join(tmpdir(), "cs-mp-data-"));
    const root = mkdtempSync(join(tmpdir(), "cs-mp-srv-"));
    writeFileSync(join(root, "fabric-server-mc.1.21.1-loader.0.16.9-launcher.1.0.1.jar"), "x");
    writeFileSync(join(root, "server.properties"), "motd=old\n");
    mkdirSync(join(root, "mods"));
    const deps = { db: t.db, auth: t.auth, secret: SECRET, fetch: fake, local: { dataDir } };
    await serverService(deps).addLocal(owner, { rootDir: root, name: "Fabric" });
    const id = (await serverService(deps).listServers(owner)).find((s) => s.name === "Fabric")!.id;
    const pack = makeZip({
      "modrinth.index.json": JSON.stringify({ name: "Cfg Pack", versionId: "2", files: [{ path: "mods/sodium.jar", hashes: { sha1: "a".repeat(40) } }] }),
      "overrides/config/sodium.json": "{\"a\":1}",
      "server-overrides/config/sodium.json": "{\"a\":2}",
      "overrides/server.properties": "motd=pack\n",
      "overrides/options.dat": "binary",
    });
    const r = await modpackService(deps).import(owner, "cfg.mrpack", pack, id);
    expect(r.overrides).toEqual({ written: 2, skipped: 1 });
    expect(readFileSync(join(root, "config", "sodium.json"), "utf8")).toBe("{\"a\":2}");
    expect(readFileSync(join(root, "server.properties"), "utf8")).toBe("motd=pack\n");
    expect(existsSync(join(root, "options.dat"))).toBe(false);
    const f = await fileService(deps).read(owner, id, "server.properties");
    expect((await fileService(deps).historyContent(owner, id, f.history[0].id)).content).toBe("motd=old\n");
  });
});

describe("Modpack の未登録の jar と外部 URL(自分用の版)", () => {
  it("Modrinth に無いものは、許した先の URL から取ってハッシュが合えばアップロードとして載せる。overrides/mods の jar も載せる。合わない・許さない先は見つからないに出す", async () => {
    const { createHash } = await import("node:crypto");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const plugin = (n: string) => makeZip({ "plugin.yml": `name: ${n}\nversion: 1.0\nmain: a.B\n` }, false);
    const ext = plugin("ExtPlugin");
    const hosts: string[] = [];
    const fetch2: FetchLike = async (url, init) => {
      const u = new URL(url);
      if (u.host === "api.modrinth.com") return fake(url, init);
      hosts.push(u.host);
      if (u.host === "github.com") return new Response(null, { status: 302, headers: { location: "https://objects.githubusercontent.com/ext.jar" } });
      if (u.host === "objects.githubusercontent.com") return new Response(Buffer.from(ext));
      throw new Error("想定外の接続先: " + url);
    };
    const t2 = await setup({ mode: "self" });
    const deps = { db: t2.db, auth: t2.auth, secret: SECRET, fetch: fetch2, local: { dataDir: mkdtempSync(join(tmpdir(), "cs-mp-")) } };
    const own = t2.headers(await t2.signUp("オーナー", "owner@example.com"));
    const sha512 = createHash("sha512").update(ext).digest("hex");
    const pack = makeZip({
      "modrinth.index.json": JSON.stringify({ name: "Ext", versionId: "1", files: [
        { path: "mods/sodium.jar", hashes: { sha1: "a".repeat(40) } },
        { path: "mods/ext.jar", hashes: { sha1: "e".repeat(40), sha512 }, downloads: ["https://github.com/x/y/releases/download/1/ext.jar"] },
        { path: "mods/bad.jar", hashes: { sha1: "f".repeat(40), sha512: "0".repeat(128) }, downloads: ["https://github.com/x/y/releases/download/1/ext.jar"] },
        { path: "mods/evil.jar", hashes: { sha1: "9".repeat(40) }, downloads: ["https://example.com/evil.jar"] },
      ] }),
      "overrides/mods/Local.jar": plugin("LocalPlugin"),
    });
    const r = await modpackService(deps).import(own, "ext.mrpack", pack);
    expect(r.uploaded.sort()).toEqual(["Local.jar", "ext.jar"]);
    expect(r.missing.sort()).toEqual(["bad.jar", "evil.jar"]);
    expect(hosts).not.toContain("example.com");
    const items = (await libraryService(deps).catalog(own)).items.map((i) => [i.title, i.source]).sort();
    expect(items).toEqual([["ExtPlugin", "upload"], ["LocalPlugin", "upload"], ["Sodium", "modrinth"]]);
    expect((await setService(deps).list(own))[0].items.length).toBe(3);
  });
});
