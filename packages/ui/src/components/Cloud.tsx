import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CloudDevice, type CloudView, type LeadRole } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { cloudNotes, localError, type Model } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";
import { Segmented } from "./Settings.tsx";

/** The hub: setting this computer up for it, the devices it trusts, and which computer manages. */
export function CloudDialog({ onClose, onInfo }: { onClose: () => void; onInfo: (message: string) => void }) {
  const { t } = useI18n();
  const [view, setView] = useState<CloudView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Only the newest answer counts: one asked for before a change would show the list without it. */
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    try {
      const v = await api.cloud();
      if (mine === asked.current) setView(v);
    } catch (e) {
      if (mine === asked.current) setError(e instanceof ApiError && e.status === 401 ? t("cloud_noToken") : localError((e as Error).message, t));
    }
  }, [t]);
  // Devices come and go, and approvals wait: looked at again while it is open, once the last look is over.
  useEffect(() => {
    let timer = 0;
    let open = true;
    const look = async () => {
      await load();
      if (open) timer = window.setTimeout(() => void look(), 5000);
    };
    void look();
    return () => {
      open = false;
      window.clearTimeout(timer);
    };
  }, [load]);

  const act = async (work: () => Promise<string | void>) => {
    setBusy(true);
    setError(null);
    try {
      const message = await work();
      if (message) onInfo(message);
      await load();
      return true;
    } catch (e) {
      setError(localError((e as Error).message, t));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("cloud_title")} onClose={onClose}>
      {!view && !error && <p className="muted">{t("loading")}</p>}
      {view && !view.configured && <Setup busy={busy} act={act} />}
      {view?.configured && <Connected view={view} busy={busy} act={act} />}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

type Act = (work: () => Promise<string | void>) => Promise<boolean>;

function Setup({ busy, act }: { busy: boolean; act: Act }) {
  const { t } = useI18n();
  const [hub, setHub] = useState("https://");
  const [name, setName] = useState("");
  const [setupCode, setSetupCode] = useState("");
  return (
    <>
      <p className="small muted">{t("cloud_intro")}</p>
      <div className="field">
        <label htmlFor="cloud-hub">{t("cloud_hub")}</label>
        <input id="cloud-hub" className="input mono" value={hub} placeholder="https://hub.example.com" spellCheck={false} onChange={(e) => setHub(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cloud-name">{t("cloud_name")}</label>
        <input id="cloud-name" className="input" value={name} placeholder="Mac mini" maxLength={80} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cloud-setup">
          {t("cloud_setupCode")} <InfoTip text={t("cloud_setupCodeHint")} />
        </label>
        <input id="cloud-setup" className="input mono" value={setupCode} autoComplete="off" spellCheck={false} onChange={(e) => setSetupCode(e.target.value)} />
      </div>
      <div className="row">
        <span className="spacer" />
        <button
          className="btn primary"
          disabled={busy || !name.trim() || hub.trim().length < 10}
          onClick={() =>
            void act(async () => {
              const r = await api.cloudConnect({ hub: hub.trim(), name: name.trim(), ...(setupCode.trim() && { setupCode: setupCode.trim() }) });
              return t(r.state === "active" ? "cloud_connected" : "cloud_waitsToast");
            })
          }
        >
          {t("cloud_connect")}
        </button>
      </div>
    </>
  );
}

function Connected({ view, busy, act }: { view: CloudView; busy: boolean; act: Act }) {
  const { t, lang } = useI18n();
  const [code, setCode] = useState("");
  const [strong, setStrong] = useState(false);
  const [asksStrong, setAsksStrong] = useState(false);
  const online = view.status?.connected === true;
  // Not let in yet: a registration waits ten minutes, then it has to be made again.
  const pending = view.enabled === true && [view.status?.problem, view.problem].includes("waiting");
  const notes = cloudNotes(view, t, lang);
  const others = (view.devices ?? []).filter((d) => !d.me);
  const waiting = others.filter((d) => d.state === "pending").length;

  const add = () =>
    act(async () => {
      try {
        const d = await api.cloudApprove(code, strong);
        return t("cloud_approved", { name: d.name });
      } catch (e) {
        // Nobody waits with that code: a device another computer approved already is trusted here with it.
        if (e instanceof ApiError && e.status === 404) return t("cloud_trusted", { name: (await api.cloudTrust(code, strong)).name });
        if (/Face ID/.test((e as Error).message)) setAsksStrong(true);
        throw e;
      }
    }).then((ok) => {
      if (!ok) return;
      setCode("");
      setStrong(false);
      setAsksStrong(false);
    });

  return (
    <>
      <div className="row cloud-state">
        <span className={`dot ${online ? "live" : ""}`} aria-hidden="true" />
        <span className="grow">
          <b>{t(!view.enabled ? "cloud_off" : online ? "cloud_on" : "cloud_offline")}</b> <span className="mono small">{view.hub}</span>
          {notes.state && <span className="small muted block">{notes.state}</span>}
        </span>
        {pending && (
          <button className="btn tiny" disabled={busy} onClick={() => void act(async () => void (await api.cloudConnect({ hub: view.hub!, name: view.name! })))}>
            {t("cloud_again")}
          </button>
        )}
        <button className="btn tiny" disabled={busy} onClick={() => void act(async () => void (await api.cloudSettings({ enabled: !view.enabled })))}>
          {t(view.enabled ? "cloud_turnOff" : "cloud_turnOn")}
        </button>
      </div>

      <div className="cloud-code">
        <span className="small muted">
          {t("cloud_thisCode", { name: view.name ?? "" })} <InfoTip text={t("cloud_thisCodeHint")} />
        </span>
        <b className="mono">{view.code}</b>
      </div>

      <h3 className="settings-h">
        {t("cloud_addDevice")}
        {waiting > 0 && <span className="pill review">{t("cloud_waiting", { n: waiting })}</span>}
      </h3>
      <p className="small muted">{t("cloud_addHint")}</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input mono grow" aria-label={t("cloud_code")} value={code} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button className="btn primary" disabled={busy || code.replace(/[\s-]/g, "").length !== 16}>
          {t("cloud_approve")}
        </button>
      </form>
      {(asksStrong || strong) && (
        <label className="check">
          <input type="checkbox" checked={strong} onChange={(e) => setStrong(e.target.checked)} />
          {t("cloud_strong")}
        </label>
      )}

      <h3 className="settings-h">{t("cloud_devices")}</h3>
      {notes.list && (
        <p className="small muted" role="status">
          {notes.list}
        </p>
      )}
      {others.length === 0 && (!view.error || view.listedAt) && <p className="small muted">{t("cloud_noDevices")}</p>}
      <ul className="cloud-devices">
        {others.map((d) => (
          <DeviceRow key={d.kid} device={d} busy={busy} act={act} />
        ))}
      </ul>

      <h3 className="settings-h">
        {t("cloud_lead")} <InfoTip text={t("cloud_leadHint")} />
      </h3>
      <Segmented<LeadRole>
        label={t("cloud_lead")}
        value={view.lead ?? "first"}
        onChange={(lead) => void act(async () => void (await api.cloudSettings({ lead })))}
        options={[
          { value: "first", label: t("cloud_lead_first") },
          { value: "backup", label: t("cloud_lead_backup") },
          { value: "never", label: t("cloud_lead_never") },
        ]}
      />
      <p className="small muted">{t("cloud_private")}</p>
    </>
  );
}

function DeviceRow({ device: d, busy, act }: { device: CloudDevice; busy: boolean; act: Act }) {
  const { t } = useI18n();
  // Taking a device out asks once more, in place.
  const [sure, setSure] = useState<"untrust" | "revoke" | null>(null);
  const name = d.trusted?.name ?? d.name;
  const kind = t(d.kind === "node" ? "cloud_kind_node" : d.kind === "browser" ? "cloud_kind_browser" : "cloud_kind_app");
  const state = d.state === "revoked" ? t("cloud_state_revoked") : d.state === "pending" ? t("cloud_state_pending") : d.trusted ? t("cloud_state_trusted") : t("cloud_state_untrusted");
  return (
    <li>
      <span className="grow">
        <b>{name}</b> <span className="small muted">{kind}</span>
        <span className="small muted block">
          {state}
          {d.trusted && d.trusted.by !== "you" ? ` · ${t("cloud_by", { name: d.trusted.by })}` : ""}
          {d.trusted?.strong ? " · Face ID" : ""}
        </span>
      </span>
      {sure ? (
        <>
          <span className="small">{t(sure === "revoke" ? "cloud_sureRevoke" : "cloud_sureUntrust")}</span>
          <button
            className="btn tiny danger"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                setSure(null);
                if (sure === "untrust") {
                  await api.cloudUntrust(d.kid);
                  return t("cloud_untrusted", { name });
                }
                const r = await api.cloudRevoke(d.kid);
                return r.hub ? t("cloud_revoked", { name }) : t("cloud_revokedHere", { name });
              })
            }
          >
            {t("cloud_yes")}
          </button>
          <button className="btn tiny" onClick={() => setSure(null)}>
            {t("cancel")}
          </button>
        </>
      ) : (
        <>
          {d.trusted && (
            <button className="btn tiny" disabled={busy} onClick={() => setSure("untrust")}>
              {t("cloud_untrust")}
            </button>
          )}
          {d.state !== "revoked" && (
            <button className="btn tiny danger" disabled={busy} onClick={() => setSure("revoke")}>
              {t("cloud_revoke")}
            </button>
          )}
        </>
      )}
    </li>
  );
}

/** In the header, when another computer manages the project: why nothing starts here by itself. */
export function LeadNote({ model }: { model: Model }) {
  const { t } = useI18n();
  const lead = model.runners?.lead;
  if (!lead || lead.here) return null;
  return (
    <span className="count lead-note" title={t("cloud_leadNoteHint")}>
      ☁ {lead.name ? t("cloud_leadNote", { name: lead.name }) : t("cloud_leadUnknown")}
    </span>
  );
}
