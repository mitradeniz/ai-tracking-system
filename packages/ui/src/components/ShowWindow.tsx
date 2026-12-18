import { useState } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { localError, type Model } from "../model.ts";

/**
 * Brings the Terminal window a chat works in to the front, with its tab chosen: a button of its own
 * wherever the task shows (its card, its drawer, the eye), so the person finds the window at once.
 */
export function ShowWindow({
  model,
  agent,
  className = "btn small ghost",
  compact = false,
  onError,
}: {
  model: Model;
  agent: string;
  className?: string;
  /** Only the icon (on a card). */
  compact?: boolean;
  onError?: (m: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const show = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.showWindow(model.detail.key, agent);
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
      title={error ?? t("win_showHint")}
      aria-label={t("win_show")}
      onClick={(e) => {
        e.stopPropagation();
        void show();
      }}
    >
      {error ? "⚠ " : ""}
      <span aria-hidden="true">🪟</span>
      {!compact && <> {t("win_show")}</>}
    </button>
  );
}
