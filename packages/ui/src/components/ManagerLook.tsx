import { useState } from "react";
import { api, type ManagerLive, type ManagerRun, type ManagerState } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { localError, nextLook, type Model } from "../model.ts";
import { useNow } from "./Info.tsx";

/** After this long, writing to the manager offers to stop its look and answer first. */
export const LONG_LOOK_MS = 2 * 60_000;
/** Quiet for this long: said next to its last step. */
const QUIET_SHOWN_MS = 60_000;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));

/** How long the look has gone on, in minutes (0 under one). */
export function lookMinutes(live: ManagerLive, now: number): number {
  return Math.floor(Math.max(0, now - Date.parse(live.startedAt)) / 60_000);
}

/**
 * What the manager's look does right now: the tasks it looks at, for how long, how many steps, its last
 * step, a command given more than the usual time; and Stop, or Stop and look again (not while it carries
 * out what it decided).
 */
export function ManagerLook({
  projectKey,
  live,
  className = "",
  onInfo,
  onError,
}: {
  projectKey: string;
  live: ManagerLive;
  className?: string;
  onInfo?: (m: string) => void;
  onError?: (m: string) => void;
}) {
  const { t } = useI18n();
  const now = useNow(true, 1000);
  const [busy, setBusy] = useState(false);
  const elapsed = Math.max(0, now - Date.parse(live.startedAt));
  const quiet = live.lastAt ? now - Date.parse(live.lastAt) : 0;
  const stop = async (then: "leave" | "again") => {
    setBusy(true);
    try {
      await api.stopManagerLook(projectKey, then);
      onInfo?.(t(then === "again" ? "look_stoppedAgain" : "look_stopped"));
    } catch (e) {
      onError?.(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  const mins = Math.floor(elapsed / 60_000);
  const secs = Math.floor((elapsed % 60_000) / 1000);
  return (
    <div className={`mgr-look ${className}`} role="status">
      <div className="mgr-look-head">
        <span className="pulse" aria-hidden="true" />
        <b>{live.about.length ? t("look_at", { tasks: live.about.join(", ") }) : t("look_project")}</b>
        <span className="muted">
          {" · "}
          {mins > 0 ? t("look_min", { n: mins }) : t("look_sec", { n: secs })}
          {" · "}
          {t("look_steps", { n: live.steps })}
        </span>
      </div>
      {live.acting ? (
        <div className="small muted">{t("look_acting")}</div>
      ) : (
        <>
          {live.last && (
            <div className="small mgr-look-last" title={live.last}>
              {t("look_last")}: <span className="mono">{clip(live.last, 110)}</span>
              {quiet >= QUIET_SHOWN_MS && <span className="warn-text"> · {t("look_quiet", { n: minutes(quiet) })}</span>}
            </div>
          )}
          {live.long && (
            <div className="small mgr-look-long" title={live.long.command}>
              ⏳ {t("look_long", { command: clip(live.long.command, 70), n: minutes(live.long.ms) })}
              {live.long.why && <span className="muted"> · {t("look_why", { why: live.long.why })}</span>}
            </div>
          )}
          <div className="row wrap mgr-look-actions">
            <button className="btn tiny" disabled={busy} onClick={() => void stop("leave")} title={t("look_stopHint")}>
              ■ {t("look_stop")}
            </button>
            <button className="btn tiny ghost" disabled={busy} onClick={() => void stop("again")} title={t("look_againHint")}>
              ↻ {t("look_again")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** In the header: the manager waits before it looks again, until when and why. */
export function NextLook({ model }: { model: Model }) {
  const { t } = useI18n();
  const text = nextLook(model, t);
  if (!text) return null;
  const run = model.runners!.manager!.log[0];
  return (
    <span className="count lead-note" role="status" title={(run?.state === "failed" && runErrorText(run, t)) || text}>
      ⏳ {text}
    </span>
  );
}

/** The person writes to the manager while a long look goes on: send it, stop the look, and have it answer first. */
export async function sendAndAnswer(projectKey: string, text: string, images: string[] = []): Promise<ManagerState> {
  const sent = await api.messageManager(projectKey, text, images);
  try {
    return await api.stopManagerLook(projectKey, "answer");
  } catch (e) {
    // The look ended meanwhile, or carries out what it decided: the message is read right after it anyway.
    if (/is not looking at this project now|is carrying out what it decided/.test((e as Error).message)) return sent;
    throw e;
  }
}

/** Why a look did not end well, in the person's language (its own error otherwise). */
export function runErrorText(run: ManagerRun, t: ReturnType<typeof useI18n>["t"]): string | undefined {
  if (run.state === "stopped") {
    if (run.error === "Stopped by the person, to look again.") return t("look_stoppedRunAgain");
    if (run.error === "Stopped by the person, to answer them first.") return t("look_stoppedRunAnswer");
    if (run.replaced) return t("chat_stoppedEdit");
    return t("look_stoppedRun");
  }
  if (run.stalled) return t("look_stalledRun");
  return run.error && localError(run.error, t);
}

/** The last steps of a look that did not end well: what it was doing. */
export function RunTrail({ run, className = "" }: { run: ManagerRun; className?: string }) {
  const { t } = useI18n();
  if (!run.trail?.length) return null;
  return (
    <details className={`mgr-trail small ${className}`}>
      <summary>{t("look_trail", { n: run.steps ?? run.trail.length })}</summary>
      <ol className="mono">
        {run.trail.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
    </details>
  );
}
