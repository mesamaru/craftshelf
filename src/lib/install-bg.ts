// アドオンを裏で入れる(画面を閉じても、パネルが最後まで入れる)。
// 始めたらすぐ上のバーの「処理」に出し、この画面が開いていれば終わりを待って結果を返す(終わったら上のバーにも知らせる)
import { jobOutcome } from "./jobs-api";
import { jobFinished, jobsChanged } from "./jobs-ui";
import { startInstallMod } from "./library-api";

export type InstallArgs = Parameters<typeof startInstallMod>[0]["data"];
export type InstallResult = { title: string; filename: string; versionNumber: string; replaced: string[]; deps: { title: string; ok: boolean; detail: string }[]; held: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 裏で動かした処理が終わるまで待つ(1 秒ごと、長くなったら 3 秒ごと)。失敗したら、その理由で投げる */
export async function waitJob(jobId: string): Promise<{ result: string | null; detail: string }> {
  let misses = 0;
  for (let i = 0; ; i++) {
    await sleep(i < 20 ? 1000 : 3000);
    try {
      const o = await jobOutcome({ data: { id: jobId } });
      misses = 0;
      if (o.state === "done") return { result: o.result, detail: o.detail };
      if (o.state === "failed") throw Object.assign(new Error(o.error || "うまくいきませんでした"), { fromJob: true });
    } catch (e) {
      if ((e as { fromJob?: boolean }).fromJob) throw e;
      // つながらないあいだも、処理はパネルで続いている。しばらく読めなければ、待つのをやめる
      if (++misses >= 20) throw new Error("処理の様子を読めませんでした。上のバーの「処理」で結果を確かめてください");
    }
  }
}

/**
 * 入れる・更新する。裏で始めて(onStart に処理の ID)、終わったら結果を返す。
 * 待っているあいだに画面を移っても、処理は続き、終わったら上のバーに知らせる
 */
export async function installInBackground(data: InstallArgs, onStart?: (jobId: string) => void): Promise<InstallResult> {
  const { jobId } = await startInstallMod({ data });
  jobsChanged();
  onStart?.(jobId);
  const label = data.title || "アドオン";
  try {
    const { result, detail } = await waitJob(jobId);
    const head = detail.split("\n")[0];
    const r: InstallResult = result ? JSON.parse(result) : { title: label, filename: "", versionNumber: head, replaced: [], deps: [], held: false };
    jobFinished({ id: jobId, ok: true, text: `${r.title} ${r.versionNumber} を${r.replaced.length ? "更新しました" : "入れました"}` });
    return r;
  } catch (e) {
    jobFinished({ id: jobId, ok: false, text: `${label} を入れられませんでした: ${e instanceof Error ? e.message : ""}` });
    throw e;
  }
}

/** installMod と同じ呼び方で、裏で入れる(画面の各所の「入れる」「更新」から使う) */
export const installViaJob = ({ data }: { data: InstallArgs }) => installInBackground(data);
