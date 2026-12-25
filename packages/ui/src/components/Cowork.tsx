import { useCallback, useEffect, useRef, useState } from "react";
import { sideBySide, withChanges, type CoworkBlock, type Ready, type ReadyThere, type SplitChange, type SplitDropped, type Task } from "@aitrack/core";
import { api, type CheckedComputers, type GenerateJob, type ManagerProvider, type SplitSuggestion } from "../api.ts";
import { useI18n, type T } from "../i18n.ts";
import { agentName, formatDuration, localError, withoutPaths, type Model } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip, useNow } from "./Info.tsx";
import { CLI_NAME, GENERATORS, useProviders } from "./NewProject.tsx";

/** One thing a computer says: there, not there, or not known. */
interface Line {
  mark: "yes" | "no" | "unknown";
  text: string;
}

const MARK = { yes: "✓", no: "✗", unknown: "?" } as const;

/** What a computer has and lacks, in plain words. */
export function readyLines(r: Ready, model: Model, t: T): Line[] {
  const have = r.repo === "same" || r.repo === "some";
  const chats = (["yes", "no", "missing", "unknown"] as const).flatMap((signIn): Line[] => {
    const names = r.chats.filter((c) => c.signIn === signIn).map((c) => agentName(model, c.chat));
    return names.length ? [{ mark: signIn === "yes" ? "yes" : signIn === "unknown" ? "unknown" : "no", text: t(`cw_signIn_${signIn}`, { chats: names.join(", ") }) }] : [];
  });
  return [
    { mark: have ? "yes" : r.repo === "unknown" ? "unknown" : "no", text: t(`cw_repo_${r.repo}`) },
    ...(have ? [{ mark: r.push, text: t(`cw_push_${r.push}`) }] : []),
    ...(chats.length ? chats : [{ mark: "no" as const, text: t("cw_noChats") }]),
    { mark: r.disk, text: t(`cw_disk_${r.disk}`) },
    { mark: r.memory, text: t(`cw_memory_${r.memory}`) },
  ];
}

export function blockText(block: CoworkBlock, others: ReadyThere[], t: T): string {
  const name = block.computer === undefined ? t("cw_here") : (others.find((o) => o.id === block.computer)?.name ?? block.computer);
  return t(`cw_block_${block.why}`, { name });
}

/** Whether each computer is ready, and what stands against the mode. */
export function ComputersReady({ check, model }: { check: CheckedComputers; model: Model }) {
  const { t } = useI18n();
  const all: Array<{ id: string; name: string; me?: true; state: ReadyThere["state"]; ready?: Ready }> = [{ id: "", name: t("cw_here"), me: true, state: "ready", ready: check.here }, ...check.others];
  return (
    <>
      {check.blocks.length > 0 && (
        <div className="error small" role="alert">
          <b>{t("cw_blocked")}</b>
          <ul>
            {check.blocks.map((b) => (
              <li key={b.computer ?? ""}>{blockText(b, check.others, t)}</li>
            ))}
          </ul>
        </div>
      )}
      <ul className="computers">
        {all.map((c) => (
          <li key={c.id}>
            <b>{c.name}</b>
            {c.ready ? (
              <ul className="ready-lines small">
                {readyLines(c.ready, model, t).map((l) => (
                  <li key={l.text} className={l.mark === "no" ? "warn-text" : "muted"}>
                    <span aria-hidden="true">{MARK[l.mark]}</span> {l.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">{t(check.offline ? "cw_offline" : `cw_state_${c.state as Exclude<ReadyThere["state"], "ready">}`)}</p>
            )}
          </li>
        ))}
      </ul>
      {!check.others.length && <p className="small muted">{t(check.offline ? "cw_offline" : "cw_alone")}</p>}
    </>
  );
}

/** What the manager suggests, each to be taken or left, and what can run at the same time with what is taken. */
export function SplitView({
  model,
  changes,
  dropped = [],
  picked,
  onPick,
  computers,
}: {
  model: Model;
  changes: SplitChange[];
  dropped?: SplitDropped[];
  picked: ReadonlySet<string>;
  onPick: (id: string, on: boolean) => void;
  computers: number;
}) {
  const { t } = useI18n();
  const tasks: Task[] = model.detail.project?.tasks ?? [];
  const title = (id: string) => tasks.find((x) => x.id === id)?.title ?? "";
  const statusOf = (id: string) => model.snap.get(id)?.status;
  const after = withChanges(tasks, changes.filter((c) => picked.has(c.id)));
  const rounds = sideBySide(after, statusOf, computers);
  const paths = new Map(after.map((x) => [x.id, x.allowedPaths]));
  return (
    <>
      {changes.length > 0 && (
        <ul className="plan-list">
          {changes.map((c) => (
            <li key={c.id}>
              <label className="check wide-check">
                <input type="checkbox" checked={picked.has(c.id)} onChange={(e) => onPick(c.id, e.target.checked)} />
                <span>
                  <span className="mono">{c.id}</span> <strong>{title(c.id)}</strong>
                </span>
              </label>
              {c.allowedPaths && (
                <div className="small">
                  {t("cw_paths")} <span className="mono">{c.allowedPaths.join(", ")}</span>
                </div>
              )}
              {c.dependsOn && <div className="small">{t("prop_waitsFor", { tasks: c.dependsOn.join(", ") })}</div>}
              {c.mainOnly && <div className="small">{t("cw_mainOnly")}</div>}
              {c.why && <div className="small muted">{c.why}</div>}
            </li>
          ))}
        </ul>
      )}
      {dropped.length > 0 && (
        <details className="small muted">
          <summary>{t("cw_dropped", { n: dropped.length })}</summary>
          <ul>
            {dropped.map((d, i) => (
              <li key={i}>
                <span className="mono">{d.task}</span>: {t(`cw_drop_${d.why}`, { what: d.what ?? "" })}
              </li>
            ))}
          </ul>
        </details>
      )}
      <h4>
        {t("cw_rounds")} <InfoTip text={t("cw_roundsHint")} />
      </h4>
      {rounds.length ? (
        <ol className="plan-list">
          {rounds.map((round) => (
            <li key={round[0]}>
              {round.map((id, i) => (
                <span key={id} title={title(id)}>
                  {i > 0 && " · "}
                  <span className="mono">{id}</span>
                </span>
              ))}{" "}
              <span className="small muted">{t(round.length > 1 ? "cw_together" : paths.get(round[0]!)?.some((p) => p.trim()) ? "cw_one" : "cw_oneNoPaths", { n: round.length })}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">{t("cw_noTasks")}</p>
      )}
    </>
  );
}

/** Setting up that the computers work together: what each lacks, what the tasks lack, and one approval for all of it. */
export function CoworkDialog({ model, onClose, onDone, onError }: { model: Model; onClose: () => void; onDone: (message: string) => void; onError: (message: string) => void }) {
  const { t, lang } = useI18n();
  const key = model.detail.key;
  const on = model.detail.project?.settings.cowork === true;
  const [check, setCheck] = useState<CheckedComputers | null>(null);
  const [looking, setLooking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<GenerateJob | null>(null);
  const [suggestion, setSuggestion] = useState<SplitSuggestion | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [provider, setProvider] = useState<ManagerProvider | "">("");
  const [busy, setBusy] = useState(false);
  const providers = useProviders();
  const installed = GENERATORS.filter((g) => providers?.some((p) => p.id === g && p.path));
  const set = model.runners?.manager?.settings;
  const alive = useRef(true);
  const running = job?.state === "running";
  const now = useNow(running);
  const paths = withoutPaths(model);

  const look = useCallback(async () => {
    setLooking(true);
    setCheck(null);
    setError(null);
    try {
      const c = await api.coworkCheck(key);
      if (alive.current) setCheck(c);
    } catch (e) {
      if (alive.current) setError(localError((e as Error).message, t));
    } finally {
      if (alive.current) setLooking(false);
    }
  }, [key, t]);
  useEffect(() => {
    alive.current = true;
    void look();
    return () => {
      alive.current = false;
    };
  }, [look]);
  useEffect(() => {
    if (!provider && installed.length) setProvider(set?.provider && (installed as readonly string[]).includes(set.provider) ? set.provider : installed[0]!);
  }, [provider, installed, set?.provider]);

  const suggest = async () => {
    if (!provider) return;
    setError(null);
    setSuggestion(null);
    try {
      let current = await api.coworkSuggest(key, provider, lang, provider === set?.provider ? set.model : undefined);
      setJob(current);
      while (current.state === "running") {
        await new Promise((r) => window.setTimeout(r, 1000));
        if (!alive.current) return;
        current = await api.generateStatus(current.id);
        setJob(current);
      }
      if (current.state === "failed") setError(current.error ?? t("np_aiFailed"));
      if (current.state !== "done" || !current.answer) return;
      const s = await api.coworkPreview(key, current.answer);
      setSuggestion(s);
      setPicked(new Set(s.changes.map((c) => c.id)));
    } catch (e) {
      setError(localError((e as Error).message, t));
    }
  };
  const changes = (suggestion?.changes ?? []).filter((c) => picked.has(c.id));
  const approve = async () => {
    setBusy(true);
    try {
      await api.coworkApply(key, check!.at, changes);
      onDone(t("cw_done"));
      onClose();
    } catch (e) {
      onError(localError((e as Error).message, t));
      setBusy(false);
    }
  };
  // Those that answered and have the chats for it, and this one.
  const able = 1 + (check?.others.filter((o) => o.ready?.chats.length).length ?? 0);
  return (
    <Dialog title={t("cw_title")} onClose={onClose} wide>
      <p className="small muted">{t("cw_intro")}</p>
      <section className="section">
        <div className="row">
          <h3 style={{ margin: 0 }}>{t("cw_computers")}</h3>
          <span className="spacer" />
          <button className="btn small" disabled={looking || busy} onClick={() => void look()}>
            {t("cw_again")}
          </button>
        </div>
        {looking && <p className="muted small">{t("cw_looking")}</p>}
        {check && <ComputersReady check={check} model={model} />}
      </section>
      <section className="section">
        <h3 style={{ margin: 0 }}>{t("cw_tasks")}</h3>
        <p className="small muted">
          {t("ps_coworkRule")} {paths.none > 0 && <b>{t(paths.none === paths.open ? "ps_coworkNoneAll" : "ps_coworkNone", { n: paths.none, all: paths.open })}</b>}
        </p>
        {running ? (
          <div className="gen-progress">
            <div className="row">
              <span className="pulse" aria-hidden="true" />
              <strong>{t("prop_working", { cli: CLI_NAME[job!.provider] ?? job!.provider })}</strong>
              <span className="mono muted">{formatDuration(now - Date.parse(job!.startedAt))}</span>
              <span className="spacer" />
              <button className="btn small" onClick={() => void api.stopGenerate(job!.id).then(setJob)}>
                {t("run_stop")}
              </button>
            </div>
          </div>
        ) : providers && !installed.length ? (
          <p className="small muted">{t("prop_noCli")}</p>
        ) : (
          <div className="row wrap">
            <select className="input" aria-label={t("np_cli")} value={provider} onChange={(e) => setProvider(e.target.value as ManagerProvider)}>
              {installed.map((g) => (
                <option key={g} value={g}>
                  {CLI_NAME[g]}
                </option>
              ))}
            </select>
            <button className="btn" disabled={!provider || busy} onClick={() => void suggest()}>
              {t(suggestion ? "cw_suggestAgain" : "cw_suggest")}
            </button>
          </div>
        )}
        {suggestion?.summary && <p className="small">{suggestion.summary}</p>}
        {suggestion && !suggestion.changes.length && <p className="small muted">{t("cw_nothing")}</p>}
        <SplitView
          model={model}
          changes={suggestion?.changes ?? []}
          dropped={suggestion?.dropped}
          picked={picked}
          onPick={(id, yes) => setPicked((p) => new Set(yes ? [...p, id] : [...p].filter((x) => x !== id)))}
          computers={Math.max(2, able)}
        />
      </section>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {check && !check.blocks.length && (
        <p className="small">
          {t(on ? "cw_willStay" : "cw_will")} {t(changes.length ? "cw_willChange" : "cw_willNotChange", { n: changes.length })}
        </p>
      )}
      <div className="row">
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>
          {t("cancel")}
        </button>
        <button className="btn primary" disabled={!check || check.blocks.length > 0 || busy || running || looking || (on && !changes.length)} onClick={() => void approve()}>
          {t(on ? "cw_approveMore" : "cw_approve")}
        </button>
      </div>
    </Dialog>
  );
}
