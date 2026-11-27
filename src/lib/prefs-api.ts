// 画面から呼ぶ個人の設定の処理(中身は src/server/prefs.ts。本人の確認もそちらで行う)
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

export const saveMyTheme = createServerFn({ method: "POST" })
  .validator(z.object({ mode: z.string().max(10), accent: z.string().max(10), preset: z.string().max(20), dim: z.number(), blur: z.number() }))
  .handler(async ({ data }) => (await import("~/server/instance")).prefs.setTheme(getRequest().headers, data));

// 背景画像(元画像の data URL・15 MB まで。null で外す)。返すのは画面で使う場所
export const saveMyBackground = createServerFn({ method: "POST" })
  .validator(z.object({ image: z.string().max(21 * 1024 * 1024).nullable() }))
  .handler(async ({ data }) => (await import("~/server/instance")).prefs.setBackground(getRequest().headers, data.image));

// 画面の小さな設定(ライブラリの並び順など。~/lib/ui-prefs の cleanUi で捨てるものは捨てる)
export const saveMyUi = createServerFn({ method: "POST" })
  .validator(z.object({ libSort: z.string().max(10).optional(), lang: z.string().max(5).optional(),
    setup: z.object({ closed: z.boolean().optional(), skip: z.array(z.string().max(20)).max(10).optional() }).optional() }))
  .handler(async ({ data }) => (await import("~/server/instance")).prefs.setUi(getRequest().headers, data));

// ホームのウィジェットの並び(メモ・ToDo の中身も入る。~/lib/dash の cleanDash でそろえて返す)
export const saveMyDash = createServerFn({ method: "POST" })
  .validator(z.object({ layout: z.unknown() }))
  .handler(async ({ data }) => (await import("~/server/instance")).prefs.setDash(getRequest().headers, data.layout));
