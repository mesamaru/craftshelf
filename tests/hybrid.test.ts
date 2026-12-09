// Mod とプラグインの両方を入れられるサーバー(Mohist・Youer・Arclight など。0.04.52 から)。フォルダのサーバーと、偽物の Modrinth で確かめる
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { LATEST_MEMO, libraryService } from "~/server/library";
import { detectFromJar } from "~/server/local";
import type { FetchLike } from "~/server/net";
import { serverService } from "~/server/servers";
import { softwareOfName } from "~/server/software";
import { kindsOf, modSideOf, pluginSideOf } from "~/lib/platforms";
import { SOFTWARE } from "~/lib/software";
import { setup } from "./helpers";

const SECRET = "test-secret-0123456789-0123456789-abcd";
const PL = "PLUGINAA"; // プラグイン(Paper・Spigot 向け)
const MOD = "MODMODAA"; // Forge の Mod
let plVer = "1.0";
let lastFacets = "";

const cdn = (name: string) => `https://cdn.modrinth.com/data/x/${name}`;
const fake: FetchLike = async (url) => {
  const u = new URL(url);
  const json = (b: unknown, status = 200) => Response.json(b, { status });
  if (u.host === "cdn.modrinth.com") return new Response(new Uint8Array([1, 2, 3]) as BodyInit);
  if (u.host !== "api.modrinth.com") throw new Error("想定外の接続先: " + url);
  if (u.pathname === "/v2/search") {
    lastFacets = u.searchParams.get("facets") ?? "";
    return json({ hits: [] });
  }
  if (u.pathname === `/v2/project/${PL}`) return json({ id: PL, title: "EssentialsX", slug: "essentialsx", project_type: "mod" });
  if (u.pathname === `/v2/project/${MOD}`) return json({ id: MOD, title: "JEI", slug: "jei", project_type: "mod" });
  const want = u.searchParams.get("loaders") ?? "";
  const fits = (v: { loaders: string[] }) => !want || v.loaders.some((l) => want.includes(`"${l}"`));
  if (u.pathname === `/v2/project/${PL}/version`) {
    const id = `pl${plVer.replace(".", "")}00000`.slice(0, 8);
    return json([{ id, version_number: plVer, version_type: "release", date_published: "2026-01-02", loaders: ["paper", "spigot"], game_versions: ["1.20.1"],
      files: [{ primary: true, filename: `Essentials-${plVer}.jar`, url: cdn(`Essentials-${plVer}.jar`), size: 3, hashes: {} }] }].filter(fits));
  }
  if (u.pathname === `/v2/project/${MOD}/version`) {
    return json([{ id: "jei00001", version_number: "15.0", version_type: "release", date_published: "2026-01-01", loaders: ["forge"], game_versions: ["1.20.1"],
      files: [{ primary: true, filename: "jei-15.0.jar", url: cdn("jei-15.0.jar"), size: 3, hashes: {} }] }].filter(fits));
  }
  if (u.pathname === "/v2/version_files") return json({});
  return json({}, 404);
};

let t: Awaited<ReturnType<typeof setup>>;
let lib: ReturnType<typeof libraryService>;
let owner: Headers;
let id: string; // Mohist(Forge + プラグイン)
let root: string;
const ls = (dir: string) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter((n) => !n.startsWith(".")).sort() : []);

beforeAll(async () => {
  LATEST_MEMO.ms = 0;
  t = await setup();
  const deps = { db: t.db, auth: t.auth, secret: SECRET, fetch: fake, local: { dataDir: mkdtempSync(join(tmpdir(), "cs-hy-data-")) } };
  lib = libraryService(deps);
  owner = t.headers(await t.signUp("オーナー", "owner@example.com"));
  root = mkdtempSync(join(tmpdir(), "cs-hy-srv-"));
  writeFileSync(join(root, "server.properties"), "motd=x\nlevel-name=world\n");
  for (const d of ["mods", "plugins", "world/datapacks"]) mkdirSync(join(root, d), { recursive: true });
  id = (await serverService(deps).addLocal(owner, { rootDir: root, name: "ハイブリッド" })).id;
  await lib.setProfile(owner, id, { platform: "forge_bukkit", mcVersion: "1.20.1" });
});

describe("サーバーの種類", () => {
  it("ハイブリッドは Mod・プラグイン・データパックを入れられる", () => {
    expect(kindsOf("forge_bukkit")).toEqual(["mod", "plugin", "datapack"]);
    expect(kindsOf("neoforge_bukkit")).toEqual(["mod", "plugin", "datapack"]);
    expect(kindsOf("forge")).toEqual(["mod", "datapack"]);
    expect(pluginSideOf("forge_bukkit")).toBe("paper");
    expect(pluginSideOf("paper")).toBeNull();
    expect(modSideOf("neoforge_bukkit")).toBe("neoforge");
  });

  it("jar の名前から、ハイブリッドのサーバーを見分ける", () => {
    expect(detectFromJar("mohist-1.20.1-123-server.jar").platform).toBe("forge_bukkit");
    expect(detectFromJar("youer-1.21.1-45.jar").platform).toBe("neoforge_bukkit");
    expect(detectFromJar("arclight-neoforge-1.21.1-1.0.0.jar").platform).toBe("neoforge_bukkit");
    expect(detectFromJar("arclight-fabric-1.21.1-1.0.0.jar").platform).toBe("fabric_bukkit");
    expect(detectFromJar("arclight-forge-1.20.1-1.0.0.jar").platform).toBe("forge_bukkit");
    expect(detectFromJar("forge-1.20.1-47.jar").platform).toBe("forge");
    expect(softwareOfName("youer-1.21.1.jar")).toBe("youer");
    expect(SOFTWARE.mohist.platform).toBe("forge_bukkit");
  });
});

describe("ハイブリッドのサーバーにプラグインを入れる", () => {
  it("一覧で、入れられる種類にプラグインも出る", async () => {
    const cat = await lib.catalog(owner);
    expect(cat.servers.find((s) => s.id === id)?.kinds).toEqual(["mod", "plugin", "datapack"]);
  });

  it("プラグインを探すときは、プラグインの作りで探す。Mod はこれまでどおり", async () => {
    await lib.search(owner, id, "", "modrinth", "plugin");
    expect(lastFacets).toContain("categories:paper");
    expect(lastFacets).not.toContain("categories:forge");
    await lib.search(owner, id, "", "modrinth");
    expect(lastFacets).toContain("categories:forge");
  });

  it("プラグインは plugins/ に、Mod は mods/ に入る。入っているものに両方が出る", async () => {
    const r = await lib.install(owner, id, PL, "modrinth", undefined, "plugin");
    expect(r.filename).toBe("Essentials-1.0.jar");
    await lib.install(owner, id, MOD);
    expect(ls("plugins")).toEqual(["Essentials-1.0.jar"]);
    expect(ls("mods")).toEqual(["jei-15.0.jar"]);
    const inst = await lib.installed(owner, id);
    expect(inst.dir).toBe("mods");
    expect(inst.plugins).toBe("plugins");
    expect(inst.items.map((i) => [i.filename, i.plugin, i.versionNumber])).toEqual([["Essentials-1.0.jar", true, "1.0"], ["jei-15.0.jar", false, "15.0"]]);
    // ライブラリにはプラグインとして載る
    expect((await lib.catalog(owner)).items.find((i) => i.projectId === PL)?.projectType).toBe("plugin");
    expect((await lib.versions(owner, id, "modrinth", PL)).map((v) => v.versionNumber)).toEqual(["1.0"]);
  });

  it("更新は plugins/ の中で入れ替える", async () => {
    expect(await lib.updates(owner, id)).toEqual([]);
    plVer = "1.1";
    expect((await lib.updates(owner, id)).map((u) => [u.filename, u.latest])).toEqual([["Essentials-1.0.jar", "1.1"]]);
    await lib.install(owner, id, PL); // 種類を渡さなくても、入っている場所のまま
    expect(ls("plugins")).toEqual(["Essentials-1.1.jar"]);
    expect(ls("mods")).toEqual(["jei-15.0.jar"]);
  });

  it("無効にする・外す・元に戻すは、plugins/ の中で行う", async () => {
    await lib.setEnabled(owner, id, "Essentials-1.1.jar", false);
    expect(ls("plugins")).toEqual(["Essentials-1.1.jar.disabled"]);
    await lib.setEnabled(owner, id, "Essentials-1.1.jar.disabled", true);
    await lib.remove(owner, id, "Essentials-1.1.jar");
    expect(ls("plugins")).toEqual(["Essentials-1.1.jar.craftshelf-removed"]);
    const changes = await lib.changes(owner, id);
    expect(changes[0].type).toBe("plugin");
    await lib.undo(owner, id, changes[0].id);
    expect(ls("plugins")).toEqual(["Essentials-1.1.jar"]);
    const item = (await lib.installed(owner, id)).items.find((i) => i.filename === "Essentials-1.1.jar");
    expect([item?.projectId, item?.plugin]).toEqual([PL, true]);
  });

  it("手で plugins/ に置いた jar も、プラグインとして出て、外せる", async () => {
    writeFileSync(join(root, "plugins", "Manual.jar"), "x");
    const item = (await lib.installed(owner, id)).items.find((i) => i.filename === "Manual.jar");
    expect(item?.plugin).toBe(true);
    await lib.remove(owner, id, "Manual.jar");
    expect(ls("plugins")).toEqual(["Essentials-1.1.jar", "Manual.jar.craftshelf-removed"]);
    expect(ls("mods")).toEqual(["jei-15.0.jar"]);
  });

  it("Mod だけのサーバー(Forge)には、プラグインを探せない", async () => {
    await lib.setProfile(owner, id, { platform: "forge", mcVersion: "1.20.1" });
    await expect(lib.search(owner, id, "", "modrinth", "plugin")).rejects.toThrow("プラグインを入れられません");
    await lib.setProfile(owner, id, { platform: "forge_bukkit", mcVersion: "1.20.1" });
  });
});
