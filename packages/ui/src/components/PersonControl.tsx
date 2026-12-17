import { useState } from "react";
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
  if (!model.runners?.manager?.settings.enabled) return null;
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
