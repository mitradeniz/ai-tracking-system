import { useCallback, useEffect, useState } from "react";
import { api, type PlanChoice, type PlanQuestion } from "../api.ts";
import { useI18n, type Key, type T } from "../i18n.ts";
import { localError, localProblems, planChangeText, type Model, type PlanLine } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";

/** In the header: changes to the shared plan that wait for the person, or that it is not in step with the other computers. */
export function PlanNote({ model, onOpen }: { model: Model; onOpen: () => void }) {
  const { t } = useI18n();
  const plan = model.runners?.plan;
  if (!plan) return null;
  return (
    <button className="count needs-you plan-note" title={plan.questions ? t("plan_noteHint") : troubleText(plan.trouble!, t)} onClick={onOpen}>
      ⚠ {!plan.questions ? t("plan_apart") : plan.questions === 1 ? t("plan_note_one") : t("plan_note", { n: plan.questions })}
    </button>
  );
}

const troubleText = ({ why, name, detail }: { why: string; name?: string; detail?: string }, t: T) => t(`plan_apart_${why}` as Key, { name: name ?? t("computer_other"), detail: localProblems(detail ?? "", t) }).trim();

/** The changes made here that did not go together with another computer's: both versions, and what the person can do. */
export function PlanChanges({ model, onClose, onInfo }: { model: Model; onClose: () => void; onInfo: (message: string) => void }) {
  const { t } = useI18n();
  const { key } = model.detail;
  const trouble = model.runners?.plan?.trouble;
  const [list, setList] = useState<PlanQuestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Another computer's change may bring one or settle one while this is open.
  const waiting = model.runners?.plan?.questions ?? 0;
  const load = useCallback(async () => {
    try {
      setList(await api.planChanges(key));
    } catch (e) {
      setError(localError((e as Error).message, t));
    }
  }, [key, t]);
  useEffect(() => void load(), [load, waiting, model.detail]);

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      onInfo(await work());
    } catch (e) {
      setError(localError((e as Error).message, t));
      await load();
    } finally {
      setBusy(false);
    }
  };
  const decide = (q: PlanQuestion, take: PlanChoice) =>
    act(async () => {
      setList(await api.decidePlanChange(key, q.id, take));
      return t("plan_decided");
    });

  return (
    <Dialog title={t("plan_title")} onClose={onClose} wide>
      {trouble && (
        <div className="warn-box" role="status">
          <span>{troubleText(trouble, t)}</span>
          {trouble.why === "other" && (
            <button className="btn small" disabled={busy} onClick={() => void act(async () => (await api.joinPlans(key), t("plan_joined")))}>
              {t("plan_join")}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {list && list.length > 0 && <p className="small muted">{t("plan_intro")}</p>}
      {list?.length === 0 && !trouble && <p className="muted">{t("plan_none")}</p>}
      <div className="plan-changes">
        {list?.map((q) => (
          <Change key={q.id} model={model} change={q} busy={busy} onTake={(take) => void decide(q, take)} />
        ))}
      </div>
    </Dialog>
  );
}

function Change({ model, change, busy, onTake }: { model: Model; change: PlanQuestion; busy: boolean; onTake: (take: PlanChoice) => void }) {
  const { t } = useI18n();
  const { what, why, mine, theirs } = planChangeText(change, model.detail.project, t);
  const label = { mine: "plan_takeMine", theirs: "plan_takeTheirs", both: "plan_takeBoth" } as const;
  return (
    <section className="plan-change" aria-label={what}>
      <h3>{what}</h3>
      <p className="small muted">{why}</p>
      <div className="plan-sides">
        <Side title={t("plan_here")} lines={mine} none={t("plan_nothing")} />
        <Side title={change.name ? t("plan_thereBy", { name: change.name }) : t("plan_there")} lines={theirs} none={t("plan_notThere")} />
      </div>
      {change.choices.length > 0 && (
        <div className="row">
          {change.choices.map((take) => (
            <button key={take} className="btn small" type="button" disabled={busy} onClick={() => onTake(take)}>
              {t(label[take])}
            </button>
          ))}
        </div>
      )}
      {change.choices.includes("both") && <p className="small muted">{t("plan_takeBothHint", { id: change.at.id ?? "" })}</p>}
    </section>
  );
}

function Side({ title, lines, none }: { title: string; lines: PlanLine[]; none: string }) {
  return (
    <div className="plan-side">
      <h4>{title}</h4>
      {lines.length === 0 && <p className="muted">{none}</p>}
      {lines.map((l) => (
        <p key={l.label} className={l.differs ? "differs" : ""}>
          {l.label && <span className="small muted">{l.label}</span>}
          <span className="plan-value">{l.text}</span>
        </p>
      ))}
    </div>
  );
}
