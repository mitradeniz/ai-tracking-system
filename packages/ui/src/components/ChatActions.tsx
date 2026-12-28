import { useCallback, useEffect, useState } from "react";
import { api, type ActionsView, type ProjectSummary } from "../api.ts";
import { actionName, logDetail, requestText, whereBy } from "../chatActions.ts";
import { CHAT_ACTIONS_EVENT } from "../hooks.ts";
import { useI18n } from "../i18n.ts";
import { formatTime, localError } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";

/** What chats may do in the app, what waits for the person and what was done; null until it is known. */
export function useChatActions(): [ActionsView | null, (v: ActionsView) => void] {
  const [view, setView] = useState<ActionsView | null>(null);
  const load = useCallback(() => void api.chatActions().then(setView, () => undefined), []);
  useEffect(() => {
    load();
    window.addEventListener(CHAT_ACTIONS_EVENT, load);
    return () => window.removeEventListener(CHAT_ACTIONS_EVENT, load);
  }, [load]);
  return [view, setView];
}

/** Above the board: a chat prepared something that waits for the person's click. */
export function ChatRequestsStrip({ view, onOpen }: { view: ActionsView | null; onOpen: () => void }) {
  const { t } = useI18n();
  const open = view?.requests ?? [];
  if (!open.length) return null;
  return (
    <div className="proposals-strip" role="status">
      <span className="proposals-icon" aria-hidden="true">
        ✋
      </span>
      <span className="grow">
        <strong>{open.length === 1 ? t("ca_strip_one") : t("ca_strip", { n: open.length })}</strong>{" "}
        <span className="muted small ellipsis">{open.slice(0, 3).map((r) => `${r.target.name}: ${actionName(r.action, t)}`).join(" · ")}</span>
      </span>
      <button className="btn small primary" onClick={onOpen}>
        {t("ca_look")}
      </button>
    </div>
  );
}

export function ChatActionsDialog({ view, projects, onView, onClose, onInfo }: { view: ActionsView | null; projects: ProjectSummary[]; onView: (v: ActionsView) => void; onClose: () => void; onInfo: (message: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (work: () => Promise<ActionsView>, said?: string) => {
    setBusy(true);
    setError(null);
    try {
      onView(await work());
      if (said) onInfo(said);
    } catch (e) {
      setError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("ca_title")} onClose={onClose} wide>
      <p className="small muted">{t("ca_hint")}</p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {!view ? (
        <p className="muted">{t("loading")}</p>
      ) : (
        <ChatActionsView
          view={view}
          projects={projects}
          busy={busy}
          onDecide={(id, yes) => void act(() => api.decideChatRequest(id, yes), t(yes ? "ca_approved" : "ca_declined"))}
          onAllow={(where, yes) => void act(() => api.allowChats(where, yes))}
        />
      )}
      <div className="row">
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>
          {t("close")}
        </button>
      </div>
    </Dialog>
  );
}

interface ViewProps {
  view: ActionsView;
  projects: Array<Pick<ProjectSummary, "key" | "name">>;
  busy: boolean;
  onDecide: (id: string, yes: boolean) => void;
  onAllow: (where: { key: string } | { hub: string }, yes: boolean) => void;
}

export function ChatActionsView({ view, projects, busy, onDecide, onAllow }: ViewProps) {
  const { t, lang } = useI18n();
  return (
    <>
      {view.requests.length > 0 && (
        <section className="section">
          <h3>{t("ca_waiting")}</h3>
          <ul className="proposal-list chat-requests">
            {view.requests.map((r) => (
              <li key={r.id} className="proposal chat-request">
                <div className="grow">
                  <strong>{r.target.name}</strong>: {requestText(r, t)}
                  {/* A chat can change the name of a project, not where its file is. */}
                  {r.target.file && <div className="small mono muted">{r.target.file}</div>}
                  {r.args.changes?.map((c) => (
                    <div key={c.id} className="small">
                      <span className="mono">{c.id}</span>
                      {c.allowedPaths && (
                        <>
                          {" "}
                          · {t("cw_paths")} <span className="mono">{c.allowedPaths.join(", ")}</span>
                        </>
                      )}
                      {c.dependsOn && <> · {t("prop_waitsFor", { tasks: c.dependsOn.join(", ") })}</>}
                      {c.mainOnly && <> · {t("cw_mainOnly")}</>}
                    </div>
                  ))}
                  <div className="small muted">
                    {t("ca_from", { chat: r.by.name, project: whereBy(r.by, t) })} · {formatTime(r.at, lang)}
                  </div>
                  {r.why && (
                    <div className="small">
                      {t("ca_why")} “{r.why}”
                    </div>
                  )}
                </div>
                <div className="row">
                  <button className="btn small" disabled={busy} onClick={() => onDecide(r.id, false)}>
                    {t("ca_no")}
                  </button>
                  <button className="btn small primary" disabled={busy} onClick={() => onDecide(r.id, true)}>
                    {t("ca_yes")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="section">
        <h3 className="row">
          <span>{t("ca_where")}</span>
          <InfoTip text={t("ca_whereHint")} />
        </h3>
        {projects.map((p) => (
          <label key={p.key} className="check wide-check">
            <input type="checkbox" disabled={busy} checked={view.allowed.projects.includes(p.key)} onChange={(e) => onAllow({ key: p.key }, e.target.checked)} />
            {p.name}
          </label>
        ))}
        {view.allowed.hub.map((id) => (
          <label key={id} className="check wide-check">
            <input type="checkbox" disabled={busy} checked onChange={() => onAllow({ hub: id }, false)} />
            <span>
              {id} <span className="small muted">{t("ca_onHub")}</span>
            </span>
          </label>
        ))}
        {!projects.length && !view.allowed.hub.length && <p className="small muted">{t("ca_noProjects")}</p>}
      </section>
      <section className="section">
        <h3>{t("ca_log")}</h3>
        {!view.log.length && <p className="small muted">{t("ca_logNone")}</p>}
        {view.log.length > 0 && (
          <ul className="facts changes">
            {view.log.map((e, i) => {
              const detail = logDetail(e, t);
              return (
                <li key={`${e.at}-${i}`}>
                  <time className="small muted" dateTime={e.at}>
                    {formatTime(e.at, lang)}
                  </time>
                  <span className="grow">
                    <b>{e.by ? `${e.by.name} (${whereBy(e.by, t)})` : e.outcome === "allowed" || e.outcome === "withdrawn" ? t("ca_you") : t("ca_unknown")}</b>
                    {" · "}
                    {e.action ? `${actionName(e.action, t)}${e.target ? ` · ${e.target.name}` : ""}` : (e.target?.name ?? "")}
                    {detail && <span className="small muted"> · {detail}</span>}
                    {e.why && <span className="small muted"> · “{e.why}”</span>}
                  </span>
                  <span className={`pill ${e.outcome === "refused" || e.outcome === "failed" ? "warn-text" : ""}`}>
                    {t(`ca_out_${e.outcome}`)}
                    {e.times ? ` ×${e.times}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
