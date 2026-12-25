import { useEffect, useState } from "react";
import type { Room } from "@aitrack/core";
import { api, type ComputersView, type ComputerView } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { computerNote, formatGB, formatTime, localError } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";

/** From here on a bar warns: little is left. In percent of what there is. */
const FULL = 90;
/** The tasks named on a computer; the rest are counted. */
const NAMED = 5;

/** The person's computers, how busy each one is and what its chats work on. */
export function ComputersDialog({ onClose, onCloud }: { onClose: () => void; onCloud: () => void }) {
  const { t } = useI18n();
  const [view, setView] = useState<ComputersView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setAtOnce = async (n: number | null) => {
    try {
      const { atOnce } = await api.setAtOnce(n);
      setView((v) => v && { ...v, computers: v.computers.map((c) => (c.me ? { ...c, atOnce } : c)) });
      setError(null);
    } catch (e) {
      setError(localError((e as Error).message, t));
    }
  };
  useEffect(() => {
    let timer = 0;
    let open = true;
    const look = async () => {
      try {
        const v = await api.computers();
        if (!open) return;
        setView(v);
        setError(null);
      } catch (e) {
        // Nothing old stays on the screen as if it were from now.
        if (open) (setView(null), setError(localError((e as Error).message, t)));
      }
      if (open) timer = window.setTimeout(() => void look(), 5000);
    };
    void look();
    return () => {
      open = false;
      window.clearTimeout(timer);
    };
  }, [t]);
  return (
    <Dialog title={t("comp_title")} onClose={onClose} wide>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {!view && !error && <p className="muted">{t("loading")}</p>}
      {view && <ComputerList view={view} onAtOnce={(n) => void setAtOnce(n)} />}
      <div className="row">
        <button className="btn ghost small" onClick={onCloud}>
          {t("hub_cloud")}
        </button>
        <span className="spacer" />
        <button className="btn ghost" onClick={onClose}>
          {t("close")}
        </button>
      </div>
    </Dialog>
  );
}

export function ComputerList({ view, now = Date.now(), onAtOnce }: { view: ComputersView; now?: number; onAtOnce?: (n: number | null) => void }) {
  const { t } = useI18n();
  return (
    <>
      {view.cloud && !view.connected && (
        <p className="small muted" role="status">
          {t("comp_noHub")}
        </p>
      )}
      <ul className="computers">
        {view.computers.map((c) => (
          <Computer key={c.kid ?? "me"} c={c} view={view} now={now} onAtOnce={onAtOnce} />
        ))}
      </ul>
      {view.computers.length === 1 && <p className="small muted">{t(view.cloud ? "comp_alone" : "comp_noCloud")}</p>}
    </>
  );
}

function Computer({ c, view, now, onAtOnce }: { c: ComputerView; view: ComputersView; now: number; onAtOnce?: (n: number | null) => void }) {
  const { t, lang } = useI18n();
  const { seen, unknown, old } = computerNote(c, view, t, lang, now);
  const v = c.vitals;
  const room = (r: Room | undefined, kind: "memory" | "disk") => r && { used: Math.round((100 * (r.total - r.free)) / r.total), text: t("comp_free", { free: formatGB(r.free, lang, kind), total: formatGB(r.total, lang, kind) }) };
  return (
    <li className={old || unknown ? "old" : undefined}>
      <div className="row wrap">
        <b>{c.name}</b>
        {c.me && <span className="pill">{t("comp_me")}</span>}
        {seen && (
          <span className={`small ${seen.on ? "cloud-online" : "muted"}`}>
            {seen.on && <span className="dot" aria-hidden="true" />}
            {seen.text}
          </span>
        )}
        <span className="spacer" />
        {v && <span className="small muted">{v.app ? t("comp_version", { version: v.app }) : t("comp_noVersion")}</span>}
      </div>
      {unknown && <p className="small muted">{unknown}</p>}
      {old && <p className="small warn-text">{old}</p>}
      <div className="computer-is">
        {v && (
          <>
            <div className="computer-bars">
              <Bar label={t("comp_cpu")} value={v.cpu === undefined ? undefined : { used: v.cpu, text: t("comp_percent", { n: v.cpu }) }} />
              <Bar label={t("comp_memory")} hint={t("comp_memoryHint")} value={room(v.memory, "memory")} />
              <Bar label={t("comp_disk")} value={room(v.disk, "disk")} />
            </div>
            <p className="small">{v.chats === undefined ? t("comp_chatsUnknown") : v.chats === 0 ? t("comp_chatsNone") : t(v.chats === 1 ? "comp_chat" : "comp_chats", { n: v.chats })}</p>
            {(v.limits ?? []).map((l, i) => (
              <p key={i} className="small warn-text">
                ⏳ {t(Date.parse(l.until) <= now ? "comp_limitOver" : l.known ? "comp_limit" : "comp_limitAbout", { cli: l.cli, time: formatTime(l.until, lang) })}
              </p>
            ))}
          </>
        )}
        {c.me && c.atOnce !== undefined && (
          <label className="small">
            {t("comp_atOnce")} <InfoTip text={t("comp_atOnceHint")} />{" "}
            <select className="input tiny" value={c.atOnce ?? ""} disabled={!onAtOnce} onChange={(e) => onAtOnce?.(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t("comp_atOnceOff")}</option>
              {[...new Set([1, 2, 3, 4, 5, 6, 8, 10, 15, 20, ...(c.atOnce ? [c.atOnce] : [])])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {c.tasks.length > 0 && (
          <ul className="computer-tasks small">
            {c.tasks.slice(0, NAMED).map((x) => (
              <li key={`${x.project} ${x.task}`}>
                <span className="mono">{x.task}</span> {x.title} <span className="muted">· {x.project}</span>
              </li>
            ))}
            {c.tasks.length > NAMED && <li className="muted">{t("comp_more", { n: c.tasks.length - NAMED })}</li>}
          </ul>
        )}
      </div>
    </li>
  );
}

function Bar({ label, hint, value }: { label: string; hint?: string; value?: { used: number; text: string } }) {
  const { t } = useI18n();
  return (
    <div className="computer-bar">
      <span className="small muted">
        {label} {hint && <InfoTip text={hint} />}
      </span>
      <span className={`computer-track ${value && value.used >= FULL ? "full" : ""}`} aria-hidden="true">
        {value && <span style={{ width: `${value.used}%` }} />}
      </span>
      <span className="small">{value?.text ?? t("comp_notKnown")}</span>
    </div>
  );
}
