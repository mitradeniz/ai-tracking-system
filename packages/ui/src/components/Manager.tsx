import { useEffect, useState } from "react";
import { managerReviews } from "@aitrack/core";
import { api, type ManagerApproval, type ManagerProvider, type ManagerRun, type ManagerSettings, type ManagerState } from "../api.ts";
import { useI18n, type Key } from "../i18n.ts";
import { agentName, askedOfManager, formatTime, localError, type Model, modelName, modelOption, refusedReason } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";
import { NewChatSettings } from "./NewChatSettings.tsx";
import { useEyeHidden } from "./ManagerEye.tsx";
import { CLI_NAME, GENERATORS, useProviders } from "./NewProject.tsx";
import { waitingForYou } from "../waiting.ts";
import { SettingsChanges } from "./SettingsChanges.tsx";
import { ACTIONS, NotDone, Skipped } from "./ManagerNotDone.tsx";
import { MessageImage } from "./ManagerChat.tsx";
import { ManagerSays } from "./Markdown.tsx";
import { ManagerLook, RunTrail, runErrorText } from "./ManagerLook.tsx";



/** Tasks put first for automatic dispatch: the person sees the order and can take tasks off. */
function FirstUp({ projectKey, tasks, onOpenTask, onError }: { projectKey: string; tasks: string[]; onOpenTask?: (id: string) => void; onError: (m: string) => void }) {
  const { t } = useI18n();
  if (!tasks.length) return null;
  const set = (list: string[]) => void api.setFirstUp(projectKey, list).catch((e: Error) => onError(e.message));
  return (
    <section className="section">
      <h3 className="row">
        <span>
          {t("mgr_firstUp")} · {tasks.length}
        </span>
        <InfoTip text={t("mgr_firstUpHint")} />
        <span className="spacer" />
        <button className="btn small ghost" onClick={() => set([])}>
          {t("mgr_firstUpClear")}
        </button>
      </h3>
      <ol className="first-up small">
        {tasks.map((id, i) => (
          <li key={id}>
            <span className="muted">{i + 1}.</span>
            {onOpenTask ? (
              <button className="linklike mono" onClick={() => onOpenTask(id)}>
                {id}
              </button>
            ) : (
              <span className="mono">{id}</span>
            )}
            <button className="icon-btn" title={t("mgr_firstUpRemove")} aria-label={t("mgr_firstUpRemove")} onClick={() => set(tasks.filter((x) => x !== id))}>
              ×
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the manager keeps across its looks; the person adds rules and removes what no longer holds. */
function ManagerNotes({ projectKey, notes, shares, onError }: { projectKey: string; notes: NonNullable<ManagerState["notes"]>; shares: boolean; onError: (m: string) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const add = async () => {
    const text = draft.trim();
    if (!text) return;
    try {
      // Not ticked, nothing is said of where: a new one is the project's, and one that is only this computer's already stays so.
      await api.addManagerNote(projectKey, text, shares && onlyHere ? true : undefined);
      setDraft("");
      setOnlyHere(false);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <section className="section">
      <h3 className="row">
        <span>
          {t("mgr_notes")} · {notes.length}
        </span>
        <InfoTip text={shares ? `${t("mgr_notesHint")} ${t("mgr_notesShared")}` : t("mgr_notesHint")} />
      </h3>
      {notes.length === 0 ? (
        <p className="small muted">{t("mgr_notesNone")}</p>
      ) : (
        <ul className="facts">
          {notes.map((n) => (
            <li key={n.text}>
              <span className="grow">{n.text}</span>
              <span className="small muted">{t(n.from === "person" ? "mgr_noteYou" : "mgr_noteManager")} · {n.at.slice(0, 10)}</span>
              {shares && (
                <label className="check small muted" title={t("mgr_noteHereHint")}>
                  <input type="checkbox" checked={n.here === true} onChange={(e) => void api.placeManagerNote(projectKey, n.text, e.target.checked).catch((err: Error) => onError(err.message))} />
                  {t("mgr_noteHere")}
                </label>
              )}
              <button
                className="icon-btn"
                title={t("facts_remove")}
                aria-label={t("facts_remove")}
                onClick={() => void api.removeManagerNotes(projectKey, [n.text]).catch((e: Error) => onError(e.message))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <input
          className="input grow"
          value={draft}
          maxLength={300}
          placeholder={t("mgr_notePlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
          }}
        />
        {shares && (
          <label className="check small" title={t("mgr_noteHereHint")}>
            <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
            {t("mgr_noteHere")}
          </label>
        )}
        <button className="btn small" disabled={!draft.trim()} onClick={() => void add()}>
          {t("mgr_noteAdd")}
        </button>
      </div>
    </section>
  );
}

/** What the manager left for the person in its recent runs, newest first, once each. */
function leftForYou({ log, left, leftThere }: ManagerState): string[] {
  // What the manager on another computer left, and still waits as it did then, is newer than what was left here.
  const out = [...(left ?? []).filter((l) => l.there && l.message).map((l) => `${l.task}: ${l.message}`), ...(leftThere ?? [])];
  const seen = new Set(out);
  for (const run of log) {
    for (const item of run.forYou) {
      if (seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
  }
  return out.slice(0, 12);
}

/** Header switch: hand the project to a manager CLI, e.g. for the night. */
export function ManagerSwitch({ model, onOpen, onError, onInfo }: { model: Model; onOpen: () => void; onError: (m: string) => void; onInfo: (m: string) => void }) {
  const { t } = useI18n();
  const state = model.runners?.manager;
  const [eyeHidden, setEyeHidden] = useEyeHidden(model.detail.key);
  if (!state) return null;
  const on = state.settings.enabled;
  // What waits for the person, as the eye counts it.
  const waiting = waitingForYou(model, state.log, state.settings, t, state.left).length;
  // Who reviews finished work: the manager, or the person. Also a rule the person may give the manager.
  const reviews = managerReviews(state.settings);
  const toggleReview = async () => {
    const s = state.settings;
    try {
      await api.saveManager(model.detail.key, reviews ? { review: false } : { review: true, ...(!(s.approveDone || s.fullAuto || s.fullAuthority) && { fullAuto: true }) });
      onInfo(t(reviews ? "mgr_reviewMeSet" : "mgr_reviewManagerSet"));
    } catch (e) {
      onError(localError((e as Error).message, t));
    }
  };
  const toggle = async () => {
    // Turning it on goes through the dialog: the person picks the CLI and reads what it may do.
    if (!on) {
      onOpen();
      return;
    }
    try {
      await api.saveManager(model.detail.key, { enabled: false });
      onInfo(t("mgr_disabled"));
    } catch (e) {
      onError(localError((e as Error).message, t));
    }
  };
  return (
    <div className={`auto-dispatch manager-switch ${on ? "on" : ""}`} title={t("mgr_hint")}>
      <button className="switch" role="switch" aria-checked={on} onClick={() => void toggle()}>
        <span className="knob" aria-hidden="true" />
        <span>{t("mgr_switch")}</span>
      </button>
      {on && (
        <span className="small muted">{CLI_NAME[state.settings.provider] ?? state.settings.provider}</span>
      )}
      {on && (
        <button className="switch review-switch" role="switch" aria-checked={reviews} title={t(reviews ? "mgr_reviewOnHint" : "mgr_reviewOffHint")} onClick={() => void toggleReview()}>
          <span className="knob" aria-hidden="true" />
          <span>{t("mgr_reviewSwitch")}</span>
        </button>
      )}
      {state.running && (
        <span className="badge busy" title={t("mgr_working")}>
          <span className="pulse" aria-hidden="true" />
        </span>
      )}
      {on && eyeHidden && (
        <button className="btn tiny ghost eye-show" onClick={() => setEyeHidden(false)} title={t("eye_show")} aria-label={t("eye_show")}>
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
          </svg>
        </button>
      )}
      <button className="btn tiny ghost" onClick={onOpen} title={t("mgr_title")} aria-label={t("mgr_title")}>
        ⚙{waiting > 0 && <span className="count-dot">{waiting}</span>}
      </button>
    </div>
  );
}

function ApprovalEntry({
  approval: a,
  lang,
  onOpenTask,
  onSeen,
}: {
  approval: ManagerApproval;
  lang: string;
  onOpenTask?: (id: string) => void;
  onSeen: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className={`mgr-approval ${a.seen ? "seen" : "unseen"}`}>
      <div className="row small">
        <span aria-hidden="true">✓</span>
        {onOpenTask ? (
          <button className="linklike mono" onClick={() => onOpenTask(a.task)}>
            {a.task}
          </button>
        ) : (
          <span className="mono">{a.task}</span>
        )}
        <span className="grow">{a.title}</span>
        <span className="muted">{formatTime(a.at, lang)}</span>
        {!a.seen && (
          <button className="btn tiny ghost" onClick={onSeen}>
            {t("appr_seen")}
          </button>
        )}
      </div>
      {a.check && (
        <div className="small appr-check">
          <strong>{t("appr_check")}:</strong> {a.check}
        </div>
      )}
      {a.note && (
        <div className="small muted">
          {t("appr_why")}: {a.note}
        </div>
      )}
      {a.pr && <div className="small muted mono">PR: {a.pr}</div>}
    </div>
  );
}

export function RunEntry({ run, projectKey, lang, onOpenTask }: { run: ManagerRun; projectKey: string; lang: string; onOpenTask?: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <div className={`mgr-run mgr-${run.state}`}>
      <div className="row small">
        <span className={`pill run-${run.state === "running" ? "running" : run.state === "done" ? "done" : run.state === "stopped" ? "stopped" : "failed"}`}>
          {t(`mgr_state_${run.state}` as Key)}
        </span>
        <span className="muted">
          {formatTime(run.startedAt, lang)} · {t(run.trigger === "auto" ? "mgr_trigger_auto" : "mgr_trigger_manual")} · {CLI_NAME[run.provider] ?? run.provider}
          {run.model ? ` · ${modelName(run.model)}` : ""}
        </span>
      </div>
      {run.message && (
        <div className="small mgr-said">
          <strong>{t("mgr_message")}:</strong>{" "}
          {run.message
            .split("\n\n")
            .map((m) => askedOfManager(m, t))
            .join("\n\n")}
          {run.messages?.some((m) => m.images?.length) && (
            <div className="chat-images">
              {run.messages.flatMap((m) => m.images ?? []).map((id) => (
                <MessageImage key={id} projectKey={projectKey} id={id} />
              ))}
            </div>
          )}
        </div>
      )}
      {run.reply && <ManagerSays label={t("mgr_reply")} text={run.reply} className="small" />}
      {run.reply && <NotDone run={run} />}
      {run.summary && <ManagerSays text={run.summary} className="small" />}
      {!run.reply && <Skipped n={run.actions.filter((a) => a.skipped === "person").length} />}
      {run.error && <div className={run.state === "stopped" ? "small muted" : "error small"}>{runErrorText(run, t)}</div>}
      <RunTrail run={run} />
      {run.actions.length > 0 && (
        <ul className="mgr-actions small">
          {run.actions.map((a, i) => (
            <li key={i} className={a.ok ? "" : a.skipped ? "mgr-action-skipped" : "mgr-action-failed"}>
              <span aria-hidden="true">{a.ok ? "✓" : a.skipped ? "👤" : "✕"}</span>{" "}
              <strong>{ACTIONS.has(a.type) ? t(`mgr_action_${a.type}` as Key) : a.type}</strong>{" "}
              {a.task &&
                (onOpenTask ? (
                  <button className="linklike mono" onClick={() => onOpenTask(a.task!)}>
                    {a.task}
                  </button>
                ) : (
                  <span className="mono">{a.task}</span>
                ))}{" "}
              <span className="muted" title={a.skipped ? a.detail : undefined}>
                {a.skipped ? t("mgr_skippedPerson") : a.ok ? a.detail : refusedReason(a.detail, t)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Choose the manager CLI, hand the project over or take it back, and see what it did. */
export function ManagerDialog({
  model,
  onClose,
  onInfo,
  onError,
  onOpenTask,
}: {
  model: Model;
  onClose: () => void;
  onInfo: (m: string) => void;
  onError: (m: string) => void;
  onOpenTask?: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const key = model.detail.key;
  const state = model.runners?.manager;
  const providers = useProviders();
  const installed = GENERATORS.filter((g) => providers?.some((p) => p.id === g && p.path));
  const [draft, setDraft] = useState<ManagerSettings | null>(state?.settings ?? null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!draft && state) setDraft(state.settings);
  }, [draft, state]);
  // A CLI that is not installed is replaced by the first one that is.
  useEffect(() => {
    if (draft && providers && installed.length && !(installed as readonly string[]).includes(draft.provider)) setDraft({ ...draft, provider: installed[0]!, model: undefined });
  }, [draft, providers, installed]);
  if (!state || !draft) return null;
  const on = state.settings.enabled;
  const models = providers?.find((p) => p.id === draft.provider)?.models ?? [];
  const forYou = leftForYou(state);
  const manualChats = (model.detail.project?.agents ?? []).filter((a) => (model.runners?.settings.chats[a.id]?.provider ?? "manual") === "manual");
  const authority = Boolean(draft.fullAuthority);
  // The person reviews finished work themselves: the manager neither approves nor sends back, whatever its authority.
  const personReviews = draft.review === false;
  const reviewing = !personReviews && (Boolean(draft.fullAuto) || authority);
  const approving = !personReviews && (draft.approveDone || reviewing);

  const save = async (patch: Partial<ManagerSettings>, message?: string) => {
    setBusy(true);
    try {
      const next = await api.saveManager(key, patch);
      setDraft(next.settings);
      if (message) onInfo(message);
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  const settingsPatch = (): Partial<ManagerSettings> => ({
    provider: draft.provider,
    model: draft.model ?? "",
    resumeStopped: draft.resumeStopped,
    approveDone: draft.approveDone,
    fullAuto: Boolean(draft.fullAuto),
    mergeGreen: Boolean(draft.mergeGreen),
    fullAuthority: authority,
    review: !personReviews,
    chats: draft.chats ?? "asked",
  });
  const optimize = async () => {
    setBusy(true);
    try {
      const res = await api.optimizeManager(key);
      onInfo([t("mgr_optimizeStarted"), res.savingTurnedOn ? t("mgr_optimizeSaving") : ""].filter(Boolean).join(" "));
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  const runNow = async () => {
    setBusy(true);
    try {
      await api.runManager(key);
      onInfo(t("mgr_runStarted"));
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("mgr_title")} onClose={onClose} wide>
      <p className="small">{t("mgr_hint")}</p>
      {state.live && <ManagerLook projectKey={key} live={state.live} onInfo={onInfo} onError={onError} />}
      <div className="row wrap">
        <div className="field">
          <label htmlFor="mgr-cli">{t("mgr_cli")}</label>
          <select
            id="mgr-cli"
            className="input"
            value={draft.provider}
            disabled={busy}
            onChange={(e) => setDraft({ ...draft, provider: e.target.value as ManagerProvider, model: undefined })}
          >
            {(installed.length ? installed : GENERATORS).map((g) => (
              <option key={g} value={g}>
                {CLI_NAME[g]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="mgr-model">{t("run_model")}</label>
          <select id="mgr-model" className="input" value={draft.model ?? ""} disabled={busy} onChange={(e) => setDraft({ ...draft, model: e.target.value || undefined })}>
            <option value="">{t("run_modelDefault")}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {modelOption(m, t)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="check" title={authority ? t("mgr_authorityIncludes") : undefined}>
        <input
          type="checkbox"
          checked={draft.resumeStopped || authority}
          disabled={busy || authority}
          onChange={(e) => setDraft({ ...draft, resumeStopped: e.target.checked })}
        />
        {t("mgr_resume")} <InfoTip text={t("mgr_resumeHint")} />
      </label>
      <div className="review-who" role="radiogroup" aria-label={t("mgr_reviewWho")}>
        <span>{t("mgr_reviewWho")}</span>
        <label className="radio">
          <input type="radio" name="mgr-review" checked={!personReviews} disabled={busy} onChange={() => setDraft({ ...draft, review: undefined })} />
          {t("mgr_reviewManager")}
        </label>
        <label className="radio">
          <input type="radio" name="mgr-review" checked={personReviews} disabled={busy} onChange={() => setDraft({ ...draft, review: false })} />
          {t("mgr_reviewMe")}
        </label>
        <InfoTip text={t("mgr_reviewHint")} />
      </div>
      <div className="review-who" role="radiogroup" aria-label={t("mgr_chatsWho")}>
        <span>{t("mgr_chatsWho")}</span>
        {(["never", "asked", "auto"] as const).map((c) => (
          <label key={c} className="radio">
            <input
              type="radio"
              name="mgr-chats"
              checked={(draft.chats ?? "asked") === c}
              disabled={busy}
              onChange={() => setDraft({ ...draft, chats: c === "asked" ? undefined : c })}
            />
            {t(`mgr_chats_${c}` as Key)}
          </label>
        ))}
        <InfoTip text={t("mgr_chatsHint")} />
      </div>
      <NewChatSettings model={model} providers={providers} onInfo={onInfo} onError={onError} />
      <label className="check" title={personReviews ? t("mgr_reviewMeHint") : reviewing ? t(authority ? "mgr_authorityIncludes" : "mgr_fullAutoIncludes") : undefined}>
        <input
          type="checkbox"
          checked={approving}
          disabled={busy || reviewing || personReviews}
          onChange={(e) => setDraft({ ...draft, approveDone: e.target.checked })}
        />
        {t("mgr_approve")} <InfoTip text={t("mgr_approveHint")} />
      </label>
      <label className="check" title={authority ? t("mgr_authorityIncludes") : undefined}>
        <input type="checkbox" checked={reviewing} disabled={busy || authority || personReviews} onChange={(e) => setDraft({ ...draft, fullAuto: e.target.checked })} />
        {t("mgr_fullAuto")} <InfoTip text={t("mgr_fullAutoHint")} />
      </label>
      <label className="check" title={authority ? t("mgr_authorityIncludes") : approving ? undefined : t("mgr_mergeNeedsApprove")}>
        <input
          type="checkbox"
          checked={(Boolean(draft.mergeGreen) && approving) || (authority && !personReviews)}
          disabled={busy || !approving || authority}
          onChange={(e) => setDraft({ ...draft, mergeGreen: e.target.checked })}
        />
        {t("mgr_mergeGreen")} <InfoTip text={t("mgr_mergeGreenHint")} />
      </label>
      <label className="check strong-check">
        <input type="checkbox" checked={authority} disabled={busy} onChange={(e) => setDraft({ ...draft, fullAuthority: e.target.checked })} />
        {t("mgr_authority")} <InfoTip text={t("mgr_authorityHint")} />
      </label>
      <div className="mgr-notes">
        {approving && !model.detail.project?.settings.requireApproval && <p className="small muted">{t("mgr_approveUnused")}</p>}
        {((draft.mergeGreen && approving) || authority) && <p className="small muted">{t("mgr_mergeNote")}</p>}
        {authority && <p className="small warn-text">{t("mgr_authorityNote")}</p>}
        {providers && !installed.length && <p className="error small">{t("prop_noCli")}</p>}
        {manualChats.length > 0 && <p className="small muted">{t("mgr_manualChats", { chats: manualChats.map((a) => a.name).join(", ") })}</p>}
        <p className="small muted">{t("mgr_awake")}</p>
      </div>
      <div className="row wrap">
        {on ? (
          <>
            <button className="btn primary" disabled={busy} onClick={() => void save(settingsPatch(), t("mgr_saved"))}>
              {t("save")}
            </button>
            <button className="btn danger" disabled={busy} onClick={() => void save({ enabled: false }, t("mgr_disabled"))}>
              {t("mgr_off")}
            </button>
          </>
        ) : (
          <button
            className="btn primary"
            disabled={busy || (Boolean(providers) && !installed.length)}
            onClick={() => void save({ ...settingsPatch(), enabled: true }, t("mgr_enabled"))}
          >
            {t("mgr_on")}
          </button>
        )}
        <button className="btn" disabled={busy || state.running} onClick={() => void runNow()} title={t("mgr_runNowHint")}>
          {state.running ? t("mgr_working") : t("mgr_runNow")}
        </button>
        <button className="btn" disabled={busy || (Boolean(providers) && !installed.length)} onClick={() => void optimize()} title={t("mgr_optimizeHint")}>
          {t("mgr_optimize")}
        </button>
        <InfoTip text={t("mgr_optimizeHint")} />
      </div>

      {forYou.length > 0 && (
        <section className="section">
          <h3>{t("mgr_forYou")}</h3>
          <ul className="mgr-foryou">
            {forYou.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      <ManagerNotes projectKey={key} notes={state.notes ?? []} shares={state.shares === true} onError={onError} />
      <FirstUp projectKey={key} tasks={model.runners?.settings.firstUp ?? []} onOpenTask={onOpenTask} onError={onError} />
      <SettingsChanges changes={state.changes ?? []} nameOf={(chat) => agentName(model, chat)} />
      {(state.approvals?.length ?? 0) > 0 && (
        <section className="section">
          <h3 className="row">
            <span>
              {t("mgr_approvals")}
              {(state.unseen ?? 0) > 0 && <span className="pill run-done appr-new">{t("appr_new", { n: state.unseen! })}</span>}
            </span>
            <span className="spacer" />
            {(state.unseen ?? 0) > 0 && (
              <button className="btn small ghost" onClick={() => void api.approvalsSeen(key).catch((e: Error) => onError(e.message))}>
                {t("appr_allSeen")}
              </button>
            )}
          </h3>
          <p className="small muted">{t("mgr_approvalsHint")}</p>
          <div className="mgr-approvals">
            {state.approvals!.slice(0, 20).map((a) => (
              <ApprovalEntry key={`${a.task}-${a.at}`} approval={a} lang={lang} onOpenTask={onOpenTask} onSeen={() => void api.approvalsSeen(key, [a.task]).catch((e: Error) => onError(e.message))} />
            ))}
          </div>
        </section>
      )}
      <section className="section">
        <h3>{t("mgr_log")}</h3>
        {state.log.length === 0 ? (
          <p className="small muted">{t("mgr_logEmpty")}</p>
        ) : (
          <div className="mgr-log">
            {state.log.slice(0, 15).map((run) => (
              <RunEntry key={run.id} run={run} projectKey={key} lang={lang} onOpenTask={onOpenTask} />
            ))}
          </div>
        )}
      </section>
    </Dialog>
  );
}
