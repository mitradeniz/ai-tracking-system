import { useCallback, useEffect, useState } from "react";
import { api, desktop, type HubProject } from "../api.ts";
import { useI18n, type Key, type T } from "../i18n.ts";
import { localError, localProblems } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";

/** The projects on the hub that are not on this computer: the person picks one and shows its code folder. */
export function HubProjects({ onClose, onOpened, onCloud }: { onClose: () => void; onOpened: (key: string, message: string) => void; onCloud: () => void }) {
  const { t } = useI18n();
  const [list, setList] = useState<HubProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  const [allowed, setAllowed] = useState<string[]>([]);
  useEffect(() => void api.chatActions().then((v) => setAllowed(v.allowed.hub), () => undefined), []);
  const allow = async (p: HubProject, yes: boolean) => {
    setError(null);
    try {
      setAllowed((await api.allowChats({ hub: p.id }, yes)).allowed.hub);
    } catch (e) {
      setError(localError((e as Error).message, t));
    }
  };

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setList(await api.hubProjects());
      return undefined;
    } catch (e) {
      setList(null);
      return localError((e as Error).message, t);
    } finally {
      setBusy(false);
    }
  }, [t]);
  const again = useCallback(async () => {
    setError(null);
    setDone(null);
    const wrong = await load();
    if (wrong) setError(wrong);
  }, [load]);
  useEffect(() => void again(), [again]);

  const open = async (p: HubProject, folder: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { key, name } = await api.openHubProject(p.id, folder);
      onOpened(key, t("hub_opened", { name }));
    } catch (e) {
      const said = localError((e as Error).message, t);
      // Things may not be as the list has them.
      const wrong = await load();
      setError(wrong ?? said);
    }
  };

  const remove = async (p: HubProject) => {
    setBusy(true);
    setError(null);
    setDone(null);
    let said: string | null = null;
    try {
      await api.removeHubProject(p.id);
      setDone(t("hub_removed", { id: p.id }));
    } catch (e) {
      said = localError((e as Error).message, t);
    }
    const wrong = await load();
    setError(said ?? wrong ?? null);
  };

  return (
    <Dialog title={t("hub_title")} onClose={onClose} wide>
      <p className="small muted">{t("hub_hint")}</p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="small" role="status">
          {done}
        </p>
      )}
      {!list && busy && <p className="muted">{t("loading")}</p>}
      {list && <HubList list={list} busy={busy} onOpen={(p, folder) => void open(p, folder)} onRemove={(p) => void remove(p)} allowed={allowed} onAllow={(p, yes) => void allow(p, yes)} />}
      <div className="row">
        <button className="btn ghost small" onClick={onCloud}>
          {t("hub_cloud")}
        </button>
        <span className="spacer" />
        <button className="btn" disabled={busy} onClick={() => void again()}>
          {t("hub_again")}
        </button>
        <button className="btn ghost" onClick={onClose}>
          {t("close")}
        </button>
      </div>
    </Dialog>
  );
}

/** Why it cannot be opened here, and what to do. */
export function whyNot(p: HubProject, t: T): string {
  const key = p.why === "closed" && p.mine ? "closedMine" : p.why;
  return t(`hub_why_${key}` as Key, { name: p.by ?? t(p.mine ? "hub_thisComputer" : "computer_other"), detail: localProblems(p.detail ?? "", t) }).trim();
}

/** Whether its removal is offered: not while its plan is from another computer that is trusted here, as that one shares it. The hub looks at it again. */
export const mayGo = (p: HubProject) => Boolean(p.mine) || !p.by || p.why === "untrusted";

interface HubListProps {
  list: HubProject[];
  busy: boolean;
  onOpen: (p: HubProject, folder: string) => void;
  onRemove?: (p: HubProject) => void;
  /** Those that chats may open and set up here. */
  allowed?: string[];
  onAllow?: (p: HubProject, yes: boolean) => void;
  /** The one whose folder is asked for at first. */
  first?: string;
  /** The one whose removal is asked about at first. */
  sure?: string;
}

export function HubList({ list, busy, onOpen, onRemove, allowed, onAllow, first, sure }: HubListProps) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(sure ?? null);
  const [picked, setPicked] = useState(first ?? null);
  const [folder, setFolder] = useState("");
  const choose = async (p: HubProject) => {
    const at = await desktop?.chooseFolder?.(folder || undefined);
    if (!at) return;
    setFolder(at);
    onOpen(p, at);
  };
  if (list.length === 0) return <p className="muted">{t("hub_none")}</p>;
  return (
    <ul className="hub-projects">
      {list.map((p) => (
        <li key={p.id}>
          <div className="row">
            <span className="grow">
              <b>{p.name ?? p.id}</b>
              {p.name && p.name !== p.id && <span className="mono small muted"> {p.id}</span>}
              {!p.why && <span className="small muted block">{t(p.tasks === 1 ? "hub_from_one" : "hub_from", { n: p.tasks ?? 0, name: p.by ?? t("hub_thisComputer") })}</span>}
            </span>
            {!p.why && picked !== p.id && (
              <button
                className="btn small"
                disabled={busy}
                onClick={() => {
                  setPicked(p.id);
                  setFolder("");
                  void choose(p);
                }}
              >
                {t("hub_pick")}
              </button>
            )}
            {onRemove && mayGo(p) && leaving !== p.id && (
              <button className="btn small ghost" disabled={busy} onClick={() => setLeaving(p.id)}>
                {t("hub_remove")}
              </button>
            )}
          </div>
          {onRemove && mayGo(p) && leaving === p.id && (
            <div className="cloud-sure hub-sure" role="group">
              <span className="small grow">{t("hub_sure", { id: p.name && p.name !== p.id ? `${p.name} (${p.id})` : p.id })}</span>
              <button
                className="btn tiny danger"
                disabled={busy}
                onClick={() => {
                  setLeaving(null);
                  onRemove(p);
                }}
              >
                {t("hub_yes")}
              </button>
              <button className="btn tiny" onClick={() => setLeaving(null)}>
                {t("cancel")}
              </button>
            </div>
          )}
          {p.why && (
            <p className="small hub-why" role="note">
              <b>{t("hub_cannot")}</b> {whyNot(p, t)}
            </p>
          )}
          {!p.why && onAllow && (
            <label className="check wide-check small">
              <input type="checkbox" checked={allowed?.includes(p.id) === true} onChange={(e) => onAllow(p, e.target.checked)} />
              {t("ca_hubAllow")}
              <InfoTip text={t("ca_whereHint")} />
            </label>
          )}
          {!p.why && picked === p.id && (
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                onOpen(p, folder.trim());
              }}
            >
              <label htmlFor="hub-folder">{t("hub_folder")}</label>
              <div className="row">
                <input id="hub-folder" className="input mono" value={folder} placeholder="/Users/me/projects/app" spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
                {desktop?.chooseFolder && (
                  <button type="button" className="btn" disabled={busy} onClick={() => void choose(p)}>
                    {t("browse")}
                  </button>
                )}
                <button className="btn primary" disabled={busy || !folder.trim()}>
                  {t("hub_go")}
                </button>
              </div>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
