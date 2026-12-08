import type { ManagerRun } from "../api.ts";
import { useI18n, type Key } from "../i18n.ts";

/** The manager's actions that have a label of their own. */
export const ACTIONS = new Set([
  "reply",
  "choose",
  "allow",
  "wait",
  "resend",
  "close",
  "plan",
  "leave",
  "approve",
  "revise",
  "merge",
  "grant",
  "assign",
  "drop",
  "notes",
  "tune",
  "next",
  "depend",
  "stop",
  "send",
  "settings",
  "fresh",
  "settle",
  "addChat",
  "removeChat",
  "schedule",
]);

/**
 * The steps of a look that could not be carried out, right under its answer: the manager writes its
 * answer before its steps run, so "I started it" may not have happened.
 */
export function NotDone({ run, className = "" }: { run: ManagerRun; className?: string }) {
  const { t } = useI18n();
  const failed = run.state === "running" ? [] : run.actions.filter((a) => !a.ok);
  if (!failed.length) return null;
  return (
    <div className={`small mgr-notdone ${className}`} role="status">
      <strong>
        <span aria-hidden="true">⚠ </span>
        {t("mgr_notDone", { n: failed.length })}
      </strong>
      <ul>
        {failed.map((a, i) => (
          <li key={i}>
            {ACTIONS.has(a.type) ? t(`mgr_action_${a.type}` as Key) : a.type}
            {a.task ? <span className="mono"> {a.task}</span> : null}
            <span className="muted"> — {a.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
