import { useState } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { heldUntil, localError, whenText, type Model } from "../model.ts";
import { InfoTip } from "./Info.tsx";

/** A local "YYYY-MM-DDTHH:MM" for a date input. */
const inputValue = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Tomorrow, or in n days, at a given hour. */
const daysAt = (n: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(hour, 0, 0, 0);
  return d;
};

/**
 * "We look at it later": holds a task back until a time. Until then automatic dispatch does not send
 * it and the manager leaves it alone; at that time it goes first.
 */
export function LaterControl({
  model,
  taskId,
  started = false,
  onInfo,
  onError,
}: {
  model: Model;
  taskId: string;
  /** Its chat started it and it waits: held back, it goes back to the plan until then. */
  started?: boolean;
  onInfo: (m: string) => void;
  onError: (m: string) => void;
}) {
  const { t, lang } = useI18n();
  const key = model.detail.key;
  const held = heldUntil(model, taskId);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(() => inputValue(daysAt(1, 10)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const hold = async (at: Date | null) => {
    setBusy(true);
    try {
      await api.holdUntil(key, taskId, at ? at.toISOString() : null, note.trim() || undefined);
      onInfo(at ? t("later_set", { task: taskId, when: whenText(at.toISOString(), t, lang) }) : t("later_cleared", { task: taskId }));
      setOpen(false);
      setNote("");
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };

  if (held) {
    return (
      <div className="later-strip small">
        <span aria-hidden="true">⏰</span>
        <span className="grow">
          {t("later_until", { when: whenText(held.at, t, lang) })}
          <span className="muted">
            {" · "}
            {t(held.by === "manager" ? "later_byManager" : "later_byYou")}
            {held.note ? ` — ${held.note}` : ""}
          </span>
        </span>
        <button className="btn small ghost" disabled={busy} onClick={() => void hold(null)}>
          {t("later_clear")}
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="row later-row">
        <button className="btn small ghost" onClick={() => setOpen(true)}>
          ⏰ {t("later_open")}
        </button>
        <InfoTip text={started ? `${t("later_hint")} ${t("later_hintStarted")}` : t("later_hint")} />
      </div>
    );
  }
  return (
    <div className="later-box">
      <div className="row wrap">
        <button className="btn small" disabled={busy} onClick={() => void hold(daysAt(1, 9))}>
          {t("later_tomorrowAt", { time: "09:00" })}
        </button>
        <button className="btn small" disabled={busy} onClick={() => void hold(daysAt(1, 14))}>
          {t("later_tomorrowAt", { time: "14:00" })}
        </button>
        <button className="btn small" disabled={busy} onClick={() => void hold(daysAt(2, 9))}>
          {t("later_inDays", { n: 2 })}
        </button>
        <button className="btn small" disabled={busy} onClick={() => void hold(daysAt(7, 9))}>
          {t("later_inDays", { n: 7 })}
        </button>
      </div>
      <div className="row wrap">
        <input className="input later-when" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label={t("later_when")} />
        <input className="input grow" value={note} placeholder={t("later_notePlaceholder")} onChange={(e) => setNote(e.target.value)} aria-label={t("later_note")} />
        <button className="btn small primary" disabled={busy || !custom || Number.isNaN(Date.parse(custom))} onClick={() => void hold(new Date(custom))}>
          {t("later_save")}
        </button>
        <button className="btn small ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </button>
      </div>
    </div>
  );
}
