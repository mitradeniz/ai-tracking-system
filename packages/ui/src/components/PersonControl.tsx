import { useState, type ReactNode } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { agentName, localError, withPerson, type Model } from "../model.ts";
import { InfoTip } from "./Info.tsx";

/**
 * A task the person works on with its chat themselves: the manager leaves it alone until they hand
 * it back. Writing to the chat takes it; this switch does both ways.
 */
export function PersonControl({ model, taskId, onInfo, onError }: { model: Model; taskId: string; onInfo: (m: string) => void; onError: (m: string) => void }) {
  const { t } = useI18n();
  const key = model.detail.key;
  const yours = withPerson(model, taskId);
  const [busy, setBusy] = useState(false);

  const set = async (take: boolean) => {
    setBusy(true);
    try {
      await api.setWithPerson(key, taskId, take);
      onInfo(t(take ? "withYou_taken" : "withYou_handedBack", { task: taskId }));
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };

  if (yours) {
    return (
      <div className="later-strip with-you-strip small">
        <span aria-hidden="true">👤</span>
        <span className="grow">{t("withYou_strip", { agent: agentName(model, yours.agent) })}</span>
        <InfoTip text={t("withYou_hint")} />
        <button className="btn small ghost" disabled={busy} onClick={() => void set(false)}>
          {t("withYou_handBack")}
        </button>
      </div>
    );
  }
  // The manager on another computer answers the chats here too: what it asks can be kept from that one as well.
  if (!model.runners?.manager?.settings.enabled && model.runners?.lead?.here !== false) return null;
  return (
    <div className="row later-row">
      <button className="btn small ghost" disabled={busy} onClick={() => void set(true)}>
        👤 {t("withYou_take")}
      </button>
      <InfoTip text={t("withYou_hint")} />
    </div>
  );
}

/**
 * Hands a task the person works on with its chat back to the manager in one click, where the task is
 * shown (its card, the eye's list): a button of its own, so that opening the card does not do it.
 */
export function HandBack({ model, taskId, className = "btn small ghost", onDone }: { model: Model; taskId: string; className?: string; onDone?: (m: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handBack = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.setWithPerson(model.detail.key, taskId, false);
      onDone?.(t("withYou_handedBack", { task: taskId }));
    } catch (e) {
      setError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      title={error ?? t("withYou_handBackCard")}
      onClick={(e) => {
        e.stopPropagation();
        void handBack();
      }}
    >
      {error ? "⚠ " : ""}
      {t("withYou_handBack")}
    </button>
  );
}

/** The tasks the person works on with their chats themselves (not done), with the chat of each. */
export function tasksWithPerson(model: Model): Array<{ task: string; agent: string }> {
  return Object.keys(model.runners?.settings?.withPerson ?? {})
    .map((task) => ({ task, w: withPerson(model, task) }))
    .filter((x): x is { task: string; w: { agent: string; since: string } } => Boolean(x.w))
    .map((x) => ({ task: x.task, agent: x.w.agent }));
}

/**
 * Hands every task the person works on with its chat back to the manager at once. It lists them and
 * asks first: a conversation they are still in would go to the manager too.
 */
export function HandBackAll({
  model,
  className = "btn small ghost",
  children,
  onDone,
  onError,
}: {
  model: Model;
  className?: string;
  children?: ReactNode;
  onDone?: (m: string) => void;
  onError?: (m: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const list = tasksWithPerson(model);
  if (!list.length) return null;
  const handBackAll = async () => {
    const lines = list.map((x) => `• ${x.task} — ${agentName(model, x.agent)}`).join("\n");
    if (!window.confirm(t("withYou_handBackAllConfirm", { n: list.length, tasks: lines }))) return;
    setBusy(true);
    const failed: string[] = [];
    for (const x of list) {
      try {
        await api.setWithPerson(model.detail.key, x.task, false);
      } catch {
        failed.push(x.task);
      }
    }
    setBusy(false);
    if (failed.length) onError?.(t("withYou_handBackAllFailed", { tasks: failed.join(", ") }));
    if (failed.length < list.length) onDone?.(t("withYou_handedBackAll", { n: list.length - failed.length }));
  };
  return (
    <button type="button" className={className} disabled={busy} title={t("withYou_handBackAllHint", { tasks: list.map((x) => x.task).join(", ") })} onClick={() => void handBackAll()}>
      {children ?? <>👤 {t("withYou_handBackAll", { n: list.length })}</>}
    </button>
  );
}
