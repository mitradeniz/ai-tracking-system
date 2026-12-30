import type { TaskSnapshot } from "@aitrack/core";
import { useI18n } from "../i18n.ts";
import {
  heldUntil,
  withPerson,
  windowOf,
  whenText,
  agentName,
  cardNote,
  formatDuration,
  leftOpen,
  problemsNow,
  shownStatus,
  statusClass,
  statusLabel,
  viewOf,
  type Model,
  placeLine,
} from "../model.ts";
import { asksWhileWatching, openAsks, withoutAnswered } from "@aitrack/core";
import { needsYou, needsYouNote } from "../waiting.ts";
import { ComputerMark } from "./Cloud.tsx";
import { Bang, useNow } from "./Info.tsx";
import { HandBack } from "./PersonControl.tsx";
import { OpenNotes } from "./OpenNotes.tsx";
import { ShowWindow } from "./ShowWindow.tsx";
import { canCheck, ManagerCheck } from "./ManagerCheck.tsx";

interface Props {
  model: Model;
  snap: TaskSnapshot;
  onOpen: (id: string) => void;
  showAgent?: boolean;
  highlight?: "self" | "related" | null;
  onHover?: (id: string | null) => void;
}

export function TaskCard({ model, snap, onOpen, showAgent, highlight, onHover }: Props) {
  const { t, lang } = useI18n();
  const task = model.task.get(snap.id);
  if (!task) return null;
  const held = heldUntil(model, snap.id);
  const yours = withPerson(model, snap.id);
  const shown = shownStatus(snap, needsYou(model, t));
  // It asks something while it watches what it started: the manager answers it (red), or the person (amber).
  const open = withoutAnswered(viewOf(model), snap);
  const ask = asksWhileWatching(open) ? openAsks(open.issues)[0]!.issue : undefined;
  const askMine = Boolean(ask) && needsYou(model, t).has(snap.id);
  const note = (shown === "needs_you" && needsYouNote(model, snap.id, snap.status, t)) || cardNote(model, snap, t);
  const problems = problemsNow(model, snap, t);
  const place = placeLine(model, snap, t);
  const run = model.runners?.runs.find((r) => r.task === snap.id && r.state === "running");
  const now = useNow(Boolean(run));
  const classes = [
    "card",
    shown,
    snap.dispatchable ? "dispatchable" : "",
    problems.length > 0 ? "has-problems" : "",
    highlight === "self" ? "highlight" : highlight === "related" ? "related" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const who = snap.agent ?? task.agent;

  const card = (
    <button
      type="button"
      className={classes}
      onClick={() => onOpen(snap.id)}
      onMouseEnter={() => onHover?.(snap.id)}
      onMouseLeave={() => onHover?.(null)}
      title={task.title}
    >
      <div className="top">
        <span className="id">{task.id}</span>
        {snap.critical && (
          <span className="crit" title={t("critical")}>
            ●
          </span>
        )}
        {problems.length > 0 && <Bang n={problems.length} title={problems.map((p) => p.title).join("\n")} />}
        <OpenNotes open={leftOpen(model, [snap], t)} />
        {held && (
          <span className="later-mark" title={t("later_until", { when: whenText(held.at, t, lang) })}>
            ⏰ {whenText(held.at, t, lang)}
          </span>
        )}
        {yours && (
          <span className="later-mark with-you-mark" title={t("withYou_strip", { agent: agentName(model, yours.agent) })}>
            👤 {t("withYou_mark")}
          </span>
        )}
        {snap.elsewhere && !place && <ComputerMark model={model} id={snap.computer} className="later-mark" />}
        <span className="spacer" />
        {run && (
          <span className="run-time mono" title={run.lastActivity}>
            <span className="pulse" aria-hidden="true" />
            {formatDuration(now - Date.parse(run.startedAt))}
          </span>
        )}
        {showAgent && <span className="agent-chip">{agentName(model, who)}</span>}
        <span className={`pill ${snap.dispatchable ? "sendable" : statusClass(snap, shown)}`}>{snap.dispatchable ? t("sendable") : statusLabel(snap, shown, t)}</span>
      </div>
      <div className="title">{task.title}</div>
      {ask && (
        <div className={`ask-chip ${askMine ? "mine" : "manager"}`} title={`${ask.title}${ask.detail ? `\n${ask.detail}` : ""}`}>
          <span aria-hidden="true">{askMine ? "🟠" : "🔴"}</span> {t(askMine ? "ask_person" : "ask_manager")} · {ask.title}
        </div>
      )}
      {note && (
        <div className="note" title={note}>
          {note}
        </div>
      )}
      {place && (
        <div className={`note place ${place.off ? "off" : ""}`} title={place.text}>
          🖥 {place.text}
        </div>
      )}
    </button>
  );
  // It runs in a Terminal window: one click brings that window to the front. It may be finished but
  // stuck (waiting, watching, finished, or with the person): one click has the manager check it.
  const win = windowOf(model, snap.id);
  const check = canCheck(model, snap.id) && (Boolean(yours) || ["blocked", "failed", "review", "needs_you", "watching"].includes(shown));
  const icons = (win ? 1 : 0) + (check ? 1 : 0);
  const placed = icons ? (
    <div className={`card-wrap has-icons-${icons}`}>
      {card}
      <div className="card-icons">
        {check && <ManagerCheck model={model} taskId={snap.id} compact className="card-icon" />}
        {win && <ShowWindow model={model} agent={win.agent} compact className="card-icon" />}
      </div>
    </div>
  ) : (
    card
  );
  if (!yours) return placed;
  // The person talks with its chat themselves: handed back to the manager here, in one click.
  return (
    <div className="card-with-you">
      {placed}
      <HandBack model={model} taskId={snap.id} className="card-hand-back" />
    </div>
  );
}
