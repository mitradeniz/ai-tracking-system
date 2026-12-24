import { useCallback, useEffect, useState } from "react";
import { api, desktop, type HubProject } from "../api.ts";
import { useI18n, type Key, type T } from "../i18n.ts";
import { localError } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";

/** The projects on the hub that are not on this computer: the person picks one and shows its code folder. */
export function HubProjects({ onClose, onOpened, onCloud }: { onClose: () => void; onOpened: (key: string, message: string) => void; onCloud: () => void }) {
  const { t } = useI18n();
  const [list, setList] = useState<HubProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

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
    const wrong = await load();
    if (wrong) setError(wrong);
  }, [load]);
  useEffect(() => void again(), [again]);

  const open = async (p: HubProject, folder: string) => {
    setBusy(true);
    setError(null);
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

  return (
    <Dialog title={t("hub_title")} onClose={onClose} wide>
      <p className="small muted">{t("hub_hint")}</p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {!list && busy && <p className="muted">{t("loading")}</p>}
      {list && <HubList list={list} busy={busy} onOpen={(p, folder) => void open(p, folder)} />}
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
  return t(`hub_why_${key}` as Key, { name: p.by ?? t(p.mine ? "hub_thisComputer" : "computer_other"), detail: p.detail ?? "" }).trim();
}

export function HubList({ list, busy, onOpen, first }: { list: HubProject[]; busy: boolean; onOpen: (p: HubProject, folder: string) => void; /** The one whose folder is asked for at first. */ first?: string }) {
  const { t } = useI18n();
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
          </div>
          {p.why && (
            <p className="small hub-why" role="note">
              <b>{t("hub_cannot")}</b> {whyNot(p, t)}
            </p>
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
