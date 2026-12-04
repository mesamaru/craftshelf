// 処理(サーバーへの導入・セットでそろえる・本体の入れ替え・バックアップなど)の 1 行と、どの画面でも出る上のバーの「処理」のしるし。
// しるしは、動いている処理があるか、まだ見ていない終わった処理があるときだけ出し、押すとシートで様子を見られる
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { type listJobs, sharedJobs } from "./jobs-api";
import { Icon, Sheet } from "./ui";

export type Job = Awaited<ReturnType<typeof listJobs>>[number];
const STATE: Record<Job["state"], string> = { running: "実行中", queued: "待ち", done: "成功", failed: "失敗" };
const time = (s: string | null) => (s ? new Date(s).toLocaleString("ja-JP") : "");
// かかった時間(終わっていなければ今まで)
const took = (j: Job) => {
  if (!j.startedAt) return "";
  const sec = Math.max(0, Math.round(((j.finishedAt ? new Date(j.finishedAt).getTime() : Date.now()) - new Date(j.startedAt).getTime()) / 1000));
  return sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
};

/** 終わったが、結果の中に失敗がある(「失敗 1」など。セットを入れる・まとめて更新するで、一部だけ入らなかったとき) */
export const partlyFailed = (j: Job) => j.state === "done" && /失敗 [1-9]/.test(j.detail ?? "");

/** 状態のしるし(一部だけ失敗したものは「一部失敗」) */
const StateBadge = ({ j }: { j: Job }) => (partlyFailed(j) ? <span className="badge upd">一部失敗</span> : <span className={`badge state-${j.state}`}>{STATE[j.state]}</span>);

/** 途中経過の棒と「done / total · 中身」 */
function Progress({ j }: { j: Job }) {
  if (j.state !== "running" || j.progressDone == null) return null;
  return (
    <span className="job-progress small muted">
      {j.progressTotal ? <progress max={j.progressTotal} value={j.progressDone} aria-label={`${j.progressDone} / ${j.progressTotal}`} /> : null}
      <span>{j.progressTotal ? `${j.progressDone} / ${j.progressTotal}` : String(j.progressDone)}{j.progressNote && <> · <span translate="no">{j.progressNote}</span></>}</span>
    </span>
  );
}

/** 処理の 1 行(状態・何を・どのサーバー・いつ・だれ・かかった時間・結果の見出し)。押すと詳細のシート */
export function JobRow({ j }: { j: Job }) {
  const [open, setOpen] = useState(false);
  const head = (j.detail ?? "").split("\n")[0];
  const more = (j.detail ?? "").includes("\n");
  return (
    <>
      <button type="button" className="row link job-row" onClick={() => setOpen(true)} aria-label={`${j.action}の詳細`}>
        <StateBadge j={j} />
        <span className="mid">
          <span className="ttl">{j.action}{(j.serverName || j.target) && <> · <span translate="no">{[j.serverName, j.target].filter(Boolean).join(" · ")}</span></>}</span>
          <span className="sub">
            {time(j.createdAt)}{j.userName ? <> · <span translate="no">{j.userName}</span></> : " · 予約・自動"}{took(j) && <> · <span>{took(j)}</span></>}
          </span>
          <Progress j={j} />
          {head && <span className={`small${j.state === "failed" ? " error" : " muted"}`}>{head}{more && " …"}</span>}
        </span>
        <span className="chev" aria-hidden="true">›</span>
      </button>
      {open && <JobDetail j={j} onClose={() => setOpen(false)} />}
    </>
  );
}

/** 処理の詳細(終わったものは結果の全部。動いているものは途中経過) */
export function JobDetail({ j, onClose }: { j: Job; onClose: () => void }) {
  const lines = (j.detail ?? "").split("\n");
  return (
    <Sheet title={j.action} onClose={onClose}>
      <section className="group">
        <div className="row"><span className="mid"><span className="sub">状態</span></span><StateBadge j={j} /></div>
        {j.target && <div className="row"><span className="mid"><span className="sub">対象</span><span className="ttl wrap" translate="no">{j.target}</span></span></div>}
        {j.serverName && (
          <Link to="/servers/$id" params={{ id: j.serverId ?? "" }} className="row link" onClick={onClose}>
            <span className="mid"><span className="sub">サーバー</span><span className="ttl" translate="no">{j.serverName}</span></span><span className="chev" aria-hidden="true">›</span>
          </Link>
        )}
        <div className="row"><span className="mid"><span className="sub">始めた人</span><span>{j.userName ? <span translate="no">{j.userName}</span> : "予約・自動"}</span></span></div>
        <div className="row"><span className="mid"><span className="sub">受け付けた時刻</span><span>{time(j.createdAt)}</span></span></div>
        {j.startedAt && <div className="row"><span className="mid"><span className="sub">始まった時刻</span><span>{time(j.startedAt)}</span></span></div>}
        {j.finishedAt && <div className="row"><span className="mid"><span className="sub">終わった時刻</span><span>{time(j.finishedAt)}</span></span></div>}
        {took(j) && <div className="row"><span className="mid"><span className="sub">かかった時間</span><span>{took(j)}</span></span></div>}
        {j.state === "running" && j.progressDone != null && <div className="row"><span className="mid"><span className="sub">途中経過</span><Progress j={j} /></span></div>}
        {j.state === "failed" && j.progressNote && <div className="row"><span className="mid"><span className="sub">止まった段階</span><span className="wrap" translate="no">{j.progressNote}</span></span></div>}
      </section>
      <div className="gtitle">{j.state === "failed" ? "失敗した理由" : "結果"}</div>
      <section className="group">
        {j.detail
          ? <div className="row"><span className={`mid pre job-detail${j.state === "failed" ? " error" : ""}`}>{lines.map((l, i) => <span key={i} className={i === 0 ? "ttl wrap" : "wrap"}>{l}</span>)}</span></div>
          : <div className="row muted">{j.state === "running" || j.state === "queued" ? "終わると、ここに結果が出ます。画面を閉じても処理は続きます。" : "結果の記録はありません。"}</div>}
      </section>
      {j.state === "done" || j.state === "failed" ? <p className="sub">変更の内容は「操作の記録」にも残ります。</p> : null}
    </Sheet>
  );
}

/** 画面が待っていた処理が終わったことを、上のバーに知らせる(短い知らせを出す) */
export type JobDone = { id: string; ok: boolean; text: string };
const JOB_FINISHED = "craftshelf:job-finished";
export const jobFinished = (d: JobDone) => window.dispatchEvent(new CustomEvent<JobDone>(JOB_FINISHED, { detail: d }));

/** 処理を始めたことを、上のバーのしるしに知らせる(すぐ読み直して、動いているあいだは細かく見る) */
export const JOBS_CHANGED = "craftshelf:jobs";
export const jobsChanged = () => window.dispatchEvent(new Event(JOBS_CHANGED));

const SEEN = "craftshelf.jobs-seen";
const readSeen = () => {
  try {
    const v = localStorage.getItem(SEEN);
    if (v) return v;
    const now = new Date().toISOString(); // 初めて開いた端末は、前に終わったものを知らせない
    localStorage.setItem(SEEN, now);
    return now;
  } catch {
    return new Date().toISOString();
  }
};

/** 上のバーの「処理」のしるし(いつも出す)。動いている数(回る輪)・まだ見ていない終わった数(失敗があれば赤)。押すと様子のシート */
export function JobsButton() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [seen, setSeen] = useState("");
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<JobDone | null>(null);
  const [detail, setDetail] = useState("");
  const reload = () => { sharedJobs().then(setJobs, () => {}); };
  // 待っていた処理が終わったら、短い知らせを出す(8 秒で消える。押すと詳細)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      setToast((e as CustomEvent<JobDone>).detail);
      reload();
      clearTimeout(t);
      t = setTimeout(() => setToast(null), 8000);
    };
    window.addEventListener(JOB_FINISHED, on);
    return () => { window.removeEventListener(JOB_FINISHED, on); clearTimeout(t); };
  }, []);
  useEffect(() => {
    setSeen(readSeen());
    reload();
    const on = () => { setTimeout(reload, 500); setTimeout(reload, 2000); };
    window.addEventListener(JOBS_CHANGED, on);
    return () => window.removeEventListener(JOBS_CHANGED, on);
  }, []);
  const running = (jobs ?? []).filter((j) => j.state === "running" || j.state === "queued");
  // 動いているあいだは 3 秒ごと、無ければ 20 秒ごとに読み直す(読むのはパネルのデータベースだけ)
  useEffect(() => {
    const t = setInterval(reload, running.length ? 3000 : 20_000);
    return () => clearInterval(t);
  }, [running.length > 0]);
  const fresh = (jobs ?? []).filter((j) => (j.state === "done" || j.state === "failed") && !!j.finishedAt && !!seen && j.finishedAt > seen);
  const failed = fresh.filter((j) => j.state === "failed" || partlyFailed(j)).length;
  const show = () => {
    const now = new Date().toISOString();
    setSeen(now);
    try { localStorage.setItem(SEEN, now); } catch { /* 覚えられなくても開く */ }
    setOpen(true);
  };
  const label = !running.length && !fresh.length ? "処理" : running.length ? `処理 ${running.length} 件が動いています` : failed ? `処理 ${failed} 件に失敗があります` : `処理 ${fresh.length} 件が終わりました`;
  const ended = (jobs ?? []).filter((j) => j.state === "done" || j.state === "failed").slice(0, 8);
  return (
    <>
      <button type="button" className={`rbtn jobs${running.length ? " busy" : ""}`} onClick={show} aria-label={label} title={label}>
        <Icon name="jobs" />
        {running.length > 0 ? <span className="nb run">{running.length}</span> : fresh.length > 0 && <span className={`nb${failed ? "" : " ok"}`}>{failed || fresh.length}</span>}
      </button>
      {toast && createPortal( // 上のバーの外(body)に出す(バーの重なり順・ぼかしの中に閉じ込められないように)
        <div className={`job-toast${toast.ok ? "" : " bad"}`} role="status">
          <button type="button" className="mid" onClick={() => { setDetail(toast.id); setToast(null); reload(); }}>
            <span className="ttl wrap">{toast.text}</span>
            <span className="sub">押すと詳細を見られます</span>
          </button>
          <button type="button" className="x" aria-label="閉じる" onClick={() => setToast(null)}>×</button>
        </div>, document.body,
      )}
      {detail && (() => {
        const j = (jobs ?? []).find((x) => x.id === detail);
        return j ? <JobDetail j={j} onClose={() => setDetail("")} /> : null;
      })()}
      {open && (
        <Sheet title="処理" onClose={() => setOpen(false)}>
          <div className="gtitle">実行中・待ち</div>
          <section className="group">
            {running.length === 0 && <div className="row muted">いま動いている処理はありません。</div>}
            {running.map((j) => <JobRow key={j.id} j={j} />)}
          </section>
          <div className="gtitle">最近終わったもの</div>
          <section className="group">
            {ended.length === 0 && <div className="row muted">まだありません。</div>}
            {ended.map((j) => <JobRow key={j.id} j={j} />)}
            <Link to="/jobs" className="row link" onClick={() => setOpen(false)}>すべての処理を見る ›</Link>
          </section>
        </Sheet>
      )}
    </>
  );
}
