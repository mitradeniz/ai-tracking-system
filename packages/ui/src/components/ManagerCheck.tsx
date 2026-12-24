import { useState } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { localError, type Model } from "../model.ts";

/** Statuses in which a task may be finished but stuck: the manager can be asked to check it. */
const CHECKABLE = new Set(["dispatched", "in_progress", "blocked", "failed", "review"]);

/** Whether the manager can be asked to check a task now: it is on, and the task is not finished or waiting to start. */
export function canCheck(model: Model, taskId: string): boolean {
  const { status, elsewhere } = model.snap.get(taskId) ?? {};
  // Its chat is on another computer: the manager here can only leave it alone.
  if (elsewhere) return false;
  return Boolean(model.runners?.manager?.settings.enabled) && Boolean(status && CHECKABLE.has(status));
}

/**
 * "Have the manager check": for a task that may be finished but stuck (finished but blocked, "waiting
 * for CI" with nothing running, its report lost), the manager looks at it at once and puts it where it
 * really is. A task with the person is handed back first (on the server).
 */
export function ManagerCheck({
  model,
  taskId,
  className = "btn small ghost",
  compact = false,
  onInfo,
  onError,
}: {
  model: Model;
  taskId: string;
  className?: string;
  /** Only the icon (on a card). */
  compact?: boolean;
  onInfo?: (m: string) => void;
  onError?: (m: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.checkWithManager(model.detail.key, taskId);
      onInfo?.(t("mgr_checkSent", { task: taskId }));
    } catch (e) {
      const m = localError((e as Error).message, t);
      setError(m);
      onError?.(m);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      title={error ?? t("mgr_checkHint")}
      aria-label={t("mgr_check")}
      onClick={(e) => {
        e.stopPropagation();
        void check();
      }}
    >
      {error ? "⚠ " : ""}
      <span aria-hidden="true">🧭</span>
      {!compact && <> {t("mgr_check")}</>}
    </button>
  );
}
