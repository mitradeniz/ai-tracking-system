import { useState } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { localError, tidied } from "../model.ts";

/** Puts the chats' Terminal windows on this Mac in order, of all projects: below the list of projects, always at hand. */
export function TidyWindows({ compact, onDone, onError }: { compact: boolean; onDone: (m: string) => void; onError: (m: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const tidy = async () => {
    setBusy(true);
    try {
      onDone(tidied(await api.tidyWindows(), t));
    } catch (e) {
      const m = localError((e as Error).message, t);
      onError(m === t("err_automationAsks") ? t("tidy_asks") : m);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn" disabled={busy} title={t("tidy_hint")} aria-label={t("tidy_button")} onClick={() => void tidy()}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 7V4h13v10h-3" />
        <path d="M5.5 10.5V7.5H18v10h-3" />
        <rect x="3" y="11" width="12" height="9" rx="1.5" />
      </svg>
      {!compact && t("tidy_button")}
    </button>
  );
}
