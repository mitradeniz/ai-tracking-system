import type { Waiting } from "@aitrack/core";
import { useState } from "react";
import { api } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { computerOf, localError, type Model } from "../model.ts";
import { askText, managerAnswersThere } from "../waiting.ts";
import { Markdown } from "./Markdown.tsx";

/**
 * What a chat on another computer asks, with its options and a field for words: the answer goes to that computer. What
 * would give the chat a right is only shown: it is answered there. "compact": in the eye and the floating window.
 */
export function TheirAsks({ model, taskId, compact, onInfo, onError }: { model: Model; taskId: string; compact?: boolean; onInfo: (message: string) => void; onError: (message: string) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const asked = model.runners?.asks?.[taskId];
  if (!asked) return null;
  const { name, off } = computerOf(model, asked.computer, t)!;
  const small = compact ? "tiny" : "small";
  // The person may still be first: of two answers the first one counts.
  const managers = managerAnswersThere(model, taskId);

  const answer = async (w: Waiting, what: { choice: number } | { text: string }, label?: string) => {
    setBusy(true);
    try {
      const { answered } = await api.answerThere(model.detail.key, taskId, { id: w.id, ...what });
      if (answered !== "sent") return onError(t(`answered_${answered}`, { name }));
      setTexts(({ [w.id]: _sent, ...rest }) => rest);
      onInfo(label ? t("choice_sent", { label }) : t("answered_sent", { name }));
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {asked.waiting.map((w) => {
        // Finished work is approved with the button that every finished task has.
        const choices = w.choices?.map((c, i) => ({ ...c, i })).filter((c) => !c.act) ?? [];
        const text = texts[w.id] ?? "";
        const send = () => void answer(w, { text: text.trim() });
        return (
          <div key={w.id} className={`${compact ? "mini-problem" : "problem"}${managers ? "" : " needs-you"}`}>
            <div className={compact ? "mini-problem-title" : "problem-head"}>
              <span className="bang" aria-hidden="true">
                !
              </span>
              <div className="grow">
                <div className={compact ? undefined : "problem-title"}>{askText(w, t)}</div>
                {w.detail && <Markdown text={w.detail} className="small muted" />}
              </div>
              <span className="small muted">🖥 {name}</span>
            </div>
            {w.note && (
              <div className="small muted">
                {t("eye_managerSays")}: {w.note}
              </div>
            )}
            {asked.answer && choices.length > 0 && (
              <div className="problem-choices">
                {choices.map((c) => (
                  <button key={c.i} className={`btn ${small}${c.recommended ? " primary" : ""}`} disabled={busy || off} title={t("choice_pickHint")} onClick={() => void answer(w, { choice: c.i }, c.label)}>
                    {c.label}
                    {c.recommended && <span className="choice-rec"> · {t("choice_recommended")}</span>}
                  </button>
                ))}
              </div>
            )}
            {asked.answer && w.text && (
              <div className={compact ? "mini-reply" : "field compose"}>
                <textarea
                  className="input"
                  rows={2}
                  aria-label={t("run_reply")}
                  placeholder={t("run_replyPlaceholder")}
                  maxLength={4000}
                  value={text}
                  onChange={(e) => setTexts((all) => ({ ...all, [w.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim() && !busy && !off) send();
                  }}
                />
                <div className="row">
                  <span className="spacer" />
                  <button className={`btn ${small}${choices.some((c) => c.recommended) ? "" : " primary"}`} disabled={busy || off || !text.trim()} onClick={send}>
                    {t("run_reply")}
                  </button>
                </div>
              </div>
            )}
            {managers && <div className="small muted">{t("asks_manager")}</div>}
            {/* Why it cannot be answered from here now. */}
            {off ? <div className="small muted">{t("asks_off", { name })}</div> : w.strong ? <div className="small muted">{t("asks_strong", { name })}</div> : !asked.answer && model.snap.get(taskId)?.elsewhere && <div className="small muted">{t("asks_there", { name })}</div>}
          </div>
        );
      })}
    </>
  );
}
