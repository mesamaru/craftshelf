// 画面から呼ぶサーバーの操作(中身は src/server/files.ts。権限の確認もそちらで行う)
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

const svc = async () => (await import("~/server/instance")).files;
const ext = async () => (await import("~/server/instance")).extract;
const headers = () => getRequest().headers;
const sid = z.string().min(1).max(64);
const path = z.string().max(300);

export const configFiles = createServerFn({ method: "GET" })
  .validator(z.object({ ids: z.array(sid).min(2).max(8) }))
  .handler(async ({ data }) => (await svc()).configs(headers(), data.ids));

export const serverLogs = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, lines: z.number().int().min(20).max(1000).optional() }))
  .handler(async ({ data }) => (await svc()).logs(headers(), data.id, data.lines));

export const sendCommand = createServerFn({ method: "POST" })
  .validator(z.object({ id: sid, command: z.string().max(600) }))
  .handler(async ({ data }) => (await svc()).command(headers(), data.id, data.command));

export const listFiles = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, dir: path }))
  .handler(async ({ data }) => (await svc()).list(headers(), data.id, data.dir));

export const readServerFile = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, path }))
  .handler(async ({ data }) => (await svc()).read(headers(), data.id, data.path));

export const saveServerFile = createServerFn({ method: "POST" })
  .validator(z.object({ id: sid, path, content: z.string().max(600_000), base: z.string().max(600_000), create: z.boolean().optional() }))
  .handler(async ({ data }) => (await svc()).save(headers(), data.id, data.path, data.content, data.base, data.create));

export const fileHistory = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, historyId: sid }))
  .handler(async ({ data }) => (await svc()).historyContent(headers(), data.id, data.historyId));

export const filesAccess = createServerFn({ method: "GET" }).handler(async () => (await svc()).access(headers()));

export const setEditorFiles = createServerFn({ method: "POST" })
  .validator(z.object({ on: z.boolean() }))
  .handler(async ({ data }) => (await svc()).setEditorFiles(headers(), data.on));

// 圧縮ファイルの展開(src/server/extract.ts。確かめ → 始める → 進み。権限はファイルを書く権限)
const mode = z.enum(["folder", "here"]);
export const extractPlan = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, path, mode }))
  .handler(async ({ data }) => (await ext()).plan(headers(), data.id, data.path, data.mode));

export const extractStart = createServerFn({ method: "POST" })
  .validator(z.object({ id: sid, path, mode }))
  .handler(async ({ data }) => (await ext()).start(headers(), data.id, data.path, data.mode));

export const extractState = createServerFn({ method: "GET" })
  .validator(z.object({ id: sid, job: sid }))
  .handler(async ({ data }) => (await ext()).state(headers(), data.id, data.job));

export const extractCancel = createServerFn({ method: "POST" })
  .validator(z.object({ id: sid, job: sid }))
  .handler(async ({ data }) => (await ext()).cancel(headers(), data.id, data.job));

export const undoExtract = createServerFn({ method: "POST" })
  .validator(z.object({ id: sid, changeId: sid }))
  .handler(async ({ data }) => (await ext()).undo(headers(), data.id, data.changeId));
