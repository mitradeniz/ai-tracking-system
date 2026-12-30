import { useCallback, useEffect, useState, type ReactNode } from "react";
import { COMMAND_KINDS, type ProjectCommand, type ProjectInfo, type ProjectInfoState, type ProjectTech, type WorkflowEvent } from "@aitrack/core";
import { api } from "../api.ts";
import { useI18n, type Key, type T } from "../i18n.ts";
import { formatTime, localError } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";

/** What the project is made of, by its files. Collected at the button only, so the date says how old it is. */
export function ProjectInfoDialog({ projectKey, name, onClose }: { projectKey: string; name: string; onClose: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<ProjectInfoState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = useCallback(
    async (what: (key: string) => Promise<ProjectInfoState>) => {
      try {
        setState(await what(projectKey));
        setError(null);
      } catch (e) {
        setError(localError((e as Error).message, t));
      }
    },
    [projectKey, t],
  );
  useEffect(() => void ask(api.projectInfo), [ask]);
  // It goes on in the tracker, also when this screen was closed meanwhile or another window began it.
  useEffect(() => {
    if (!state?.updating) return;
    const id = window.setTimeout(() => void ask(api.projectInfo), 700);
    return () => window.clearTimeout(id);
  }, [state, ask]);

  return (
    <Dialog title={t("pi_title", { name })} onClose={onClose} wide>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {!state && !error && <p className="muted">{t("loading")}</p>}
      {state && <ProjectInfoView state={state} onUpdate={() => void ask(api.updateProjectInfo)} />}
    </Dialog>
  );
}

/** "when code is pushed (main)": when a workflow runs, in words where they are known. */
export function eventText(e: WorkflowEvent, t: T): string {
  const known: Record<string, Key> = {
    push: "pi_on_push",
    pull_request: "pi_on_pull_request",
    pull_request_target: "pi_on_pull_request",
    schedule: "pi_on_schedule",
    workflow_dispatch: "pi_on_workflow_dispatch",
    release: "pi_on_release",
    workflow_call: "pi_on_workflow_call",
    workflow_run: "pi_on_workflow_run",
  };
  const more = [
    e.branches?.length && t("pi_onBranches", { names: e.branches.join(", ") }),
    e.tags?.length && t("pi_onTags", { names: e.tags.join(", ") }),
    e.cron?.length && t("pi_onCron", { times: e.cron.join(" · ") }),
  ].filter(Boolean);
  return `${Object.hasOwn(known, e.event) ? t(known[e.event]!) : e.event}${more.length ? ` (${more.join("; ")})` : ""}`;
}

/** All of it is text from the project's files, and is shown as text. */
export function ProjectInfoView({ state, onUpdate }: { state: ProjectInfoState; onUpdate: () => void }) {
  const { t, lang } = useI18n();
  const { info, updating, failed } = state;
  const button = (
    <button className="btn primary" onClick={onUpdate} disabled={updating} aria-busy={updating}>
      {updating ? t("pi_updating") : t("pi_update")}
    </button>
  );
  return (
    <div className="project-info">
      <div className="row wrap pi-head">
        <div className="grow" aria-live="polite">
          {info ? (
            <span>
              {t("pi_updated")} <time dateTime={info.at}>{formatTime(info.at, lang)}</time>
            </span>
          ) : (
            <span>{t("pi_never")}</span>
          )}
          <InfoTip text={t("pi_hint")} />
        </div>
        {button}
      </div>
      {failed && !updating && (
        <p className="error small" role="alert">
          {t("pi_failed", { time: formatTime(failed.at, lang) })} {t(`pi_failed_${failed.why}` as Key, { folder: failed.folder ?? "" })} {info && t("pi_failedOld", { time: formatTime(info.at, lang) })}
        </p>
      )}
      {info && <Collected info={info} />}
    </div>
  );
}

function Part({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <section className="section">
      <h3 className="row">
        <span>{title}</span>
        {hint && <InfoTip text={hint} />}
      </h3>
      {children}
    </section>
  );
}

function Collected({ info }: { info: ProjectInfo }) {
  const { t } = useI18n();
  const tech = (kind: ProjectTech["kind"]) => info.tech.filter((x) => x.kind === kind);
  // Folders of which nothing is known but the name take one line together.
  const told = info.parts.filter((p) => p.about || p.name || p.uses.length);
  const rest = info.parts.filter((p) => !told.includes(p));
  return (
    <>
      {info.about && <p className="about">{info.about}</p>}
      {info.problems.length > 0 && (
        <div className="pi-problems small" role="note">
          <b>{t("pi_problems")}</b>
          <ul>
            {info.problems.map((p) => (
              <li key={p.file}>
                <span className="mono">{p.file}</span>: {t(`pi_problem_${p.why}` as Key)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Part title={t("pi_tech")} hint={t("pi_techHint")}>
        {info.tech.length === 0 && <p className="small muted">{t("pi_noTech")}</p>}
        <TechList title={t("pi_languages")} list={tech("language")} />
        <TechList title={t("pi_libraries")} list={tech("library")} />
        <TechList title={t("pi_tools")} list={tech("tool")} />
      </Part>
      <Part title={t("pi_parts")} hint={t("pi_partsHint")}>
        {info.parts.length === 0 && <p className="small muted">{t("pi_noParts")}</p>}
        {told.length > 0 && (
          <ul className="pi-list">
            {told.map((p) => (
              <li key={p.path}>
                <div className="row wrap">
                  <b className="mono">{p.path}</b>
                  {p.name && <span className="small muted mono">{p.name}</span>}
                  {p.uses.map((u) => (
                    <span key={u} className="pill">
                      {u}
                    </span>
                  ))}
                </div>
                {p.about && (
                  <div className="small muted" title={p.aboutFrom}>
                    {p.about}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {rest.length > 0 && (
          <>
            {told.length > 0 && <h4>{t("pi_otherParts")}</h4>}
            <ul className="chips">
              {rest.map((p) => (
                <li key={p.path} className="pi-tech">
                  {p.path}
                </li>
              ))}
            </ul>
          </>
        )}
      </Part>
      <Ci info={info} />
      <Part title={t("pi_commands")}>
        {info.commands.length === 0 && <p className="small muted">{t("pi_noCommands")}</p>}
        {COMMAND_KINDS.map((kind) => (
          <Commands key={kind} title={t(`pi_commands_${kind}`)} list={info.commands.filter((c) => c.kind === kind)} />
        ))}
      </Part>
      {info.more && <p className="small muted">{t("pi_more")}</p>}
    </>
  );
}

function TechList({ title, list }: { title: string; list: ProjectTech[] }) {
  if (!list.length) return null;
  return (
    <>
      <h4>{title}</h4>
      <ul className="chips">
        {list.map((x) => (
          <li key={x.name} className="pi-tech" title={x.from.join("\n")}>
            {x.name}
            {x.versions.length > 0 && <span className="muted"> {x.versions.join(" · ")}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Commands({ title, list }: { title: string; list: ProjectCommand[] }) {
  const { t } = useI18n();
  if (!list.length) return null;
  return (
    <>
      <h4>{title}</h4>
      <ul className="pi-list">
        {list.map((c) => (
          <li key={`${c.in}/${c.command}`} title={c.from}>
            <div className="row wrap">
              <code>{c.command}</code>
              {c.in && <span className="small muted">{t("pi_in", { folder: c.in })}</span>}
              {c.usual && <span className="small muted">{t("pi_usual")}</span>}
            </div>
            {c.runs && <div className="small muted mono">{c.runs}</div>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Ci({ info }: { info: ProjectInfo }) {
  const { t } = useI18n();
  const { workflows, others } = info.ci;
  const unread = info.problems.some((p) => p.file.startsWith(".github/"));
  const deploys = workflows.some((w) => w.jobs.some((j) => j.kinds.includes("deploy")));
  return (
    <Part title={t("pi_ci")} hint={t("pi_ciHint")}>
      {workflows.length === 0 && <p className="small muted">{unread ? t("pi_ciUnread") : others.length ? t("pi_ciNoGithub") : t("pi_noCi")}</p>}
      {others.length > 0 && <p className="small muted">{t("pi_ciOthers", { names: others.join(", ") })}</p>}
      {workflows.length > 0 && (
        <>
          <ul className="pi-list">
            {workflows.map((w) => (
              <li key={w.file}>
                <div className="row wrap">
                  <b>{w.name}</b>
                  <span className="small muted mono">{w.file}</span>
                </div>
                <div className="small">{w.on.length ? t("pi_runsOn", { when: w.on.map((e) => eventText(e, t)).join(", ") }) : t("pi_runsNever")}</div>
                <ul className="pi-jobs small">
                  {w.jobs.map((j) => (
                    <li key={j.id} className="row wrap">
                      <span>{j.name}</span>
                      {j.kinds.map((k) => (
                        <span key={k} className={`pill ${k === "deploy" ? "ready" : ""}`}>
                          {t(`pi_job_${k}`)}
                        </span>
                      ))}
                      {j.kinds.length === 0 && <span className="muted">{t("pi_job_unknown")}</span>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {!deploys && <p className="small muted">{t("pi_noDeploy")}</p>}
        </>
      )}
      <Results info={info} />
    </Part>
  );
}

function Results({ info }: { info: ProjectInfo }) {
  const { t, lang } = useI18n();
  const { repo, problem, at, branches, chatsUser, why } = info.runs;
  // Without a repository or any workflow there is nothing to say about results.
  if (!branches.length && !info.ci.workflows.length && !why) return null;
  const tone = { success: "sendable", failure: "failed", running: "in_progress", cancelled: "", skipped: "", other: "" } as const;
  return (
    <>
      <h4>{t("pi_results")}</h4>
      {problem && (
        <p className="small muted">
          {why ? localError(why, t) : t(`pi_runs_${problem}`, { repo: repo ?? "" })} {chatsUser && !why && t("pi_runs_own")} {at && t("pi_runsOld", { time: formatTime(at, lang) })}
        </p>
      )}
      {branches.map((b) => (
        <div key={b.name} className="pi-branch">
          <div className="small">
            <b className="mono">{b.name}</b> <span className="muted">{[b.main && t("pi_mainBranch"), b.current && t("pi_currentBranch")].filter(Boolean).join(", ")}</span>
          </div>
          {b.results.length === 0 ? (
            <p className="small muted">{t("pi_noRuns")}</p>
          ) : (
            <ul className="pi-jobs small">
              {b.results.map((r) => (
                <li key={r.workflow} className="row wrap">
                  <span>{r.workflow}</span>
                  <span className={`pill ${tone[r.result]}`}>{t(`pi_result_${r.result}`)}</span>
                  <time className="muted" dateTime={r.at}>
                    {formatTime(r.at, lang)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </>
  );
}
