import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ACCESS_LEVELS, type AccessLevel } from "@aitrack/core";
import { api, ApiError, type CloudDevice, type CloudView, type DeviceSays, type LeadRole } from "../api.ts";
import { useI18n, type T } from "../i18n.ts";
import { clockNote, cloudNotes, computerOf, keyNote, localError, type Model } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip } from "./Info.tsx";
import { Segmented } from "./Settings.tsx";

/** The hub: setting this computer up for it, the devices it trusts, and which computer manages. */
export function CloudDialog({ onClose, onInfo, onProjects }: { onClose: () => void; onInfo: (message: string) => void; onProjects: () => void }) {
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
      // Part of it may be done, or things are not as the screen has them.
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const said = error && (
    <p className="error small" role="alert">
      {error}
    </p>
  );
  return (
    <Dialog title={t("cloud_title")} onClose={onClose}>
      {!view && !error && <p className="muted">{t("loading")}</p>}
      {view?.configBroken && <SettingsBroken />}
      {view && !view.configured && (keyNote(view, t) ? <NoKey view={view} busy={busy} act={act} /> : <Setup busy={busy} act={act} />)}
      {view?.configured ? <Connected view={view} busy={busy} act={act} error={said} /> : said}
      {view?.configured && view.enabled && (
        <div className="row hub-link">
          <span className="small muted grow">{t("hub_intro")}</span>
          <button className="btn" onClick={onProjects}>
            {t("hub_title")}
          </button>
        </div>
      )}
    </Dialog>
  );
}

/** Above the form to connect: this computer was connected, and its settings are damaged. */
export function SettingsBroken() {
  const { t } = useI18n();
  return (
    <div className="warn cloud-clock" role="alert">
      <strong>{t("cloud_configBroken")}</strong>
      <span className="small">{t("cloud_configBroken_how")}</span>
    </div>
  );
}

/** In place of this computer's code: why its key cannot be read, and what to do. */
export function NoKey({ view, busy, act }: { view: CloudView; busy: boolean; act: Act }) {
  const { t } = useI18n();
  const [sure, setSure] = useState(false);
  const note = keyNote(view, t);
  if (!note) return null;
  return (
    <div className="cloud-code cloud-nokey">
      <strong role="status">{note.why}</strong>
      <span className="small">{note.how}</span>
      {note.detail && <span className="mono small">{note.detail}</span>}
      {note.renew && !sure && (
        <button className="btn" disabled={busy} onClick={() => setSure(true)}>
          {t("cloud_newKey")}
        </button>
      )}
      {note.renew && sure && <SureNewDevice busy={busy} onNo={() => setSure(false)} onYes={() => void act(() => newDevice(api, view, t)).then(() => setSure(false))} />}
    </div>
  );
}

/** What the button asks, in its place, before anything happens. */
export function SureNewDevice({ busy, onYes, onNo }: { busy: boolean; onYes: () => void; onNo: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <span className="small">{t("cloud_newKey_sure")}</span>
      <span className="row">
        <button className="btn danger" disabled={busy} onClick={onYes}>
          {t("cloud_yes")}
        </button>
        <button className="btn" disabled={busy} onClick={onNo}>
          {t("cancel")}
        </button>
      </span>
    </>
  );
}

/** A new key, and with it this computer registers at its hub again. Returns what to tell the person. */
export async function newDevice(calls: Pick<typeof api, "cloudNewKey" | "cloudConnect">, view: CloudView, t: T): Promise<string> {
  try {
    await calls.cloudNewKey();
  } catch (e) {
    // The server looked again: the key is not known to be lost.
    if (e instanceof ApiError && e.status === 409) throw new Error(t("cloud_newKey_stays"));
    throw e;
  }
  // Not connected yet, or turned off by the person: that stays for them to do.
  if (!view.configured || !view.enabled) return t("cloud_newKey_made");
  const r = await calls.cloudConnect({ hub: view.hub!, name: view.name! });
  return t(r.state === "active" ? "cloud_connected" : "cloud_waitsToast");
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

/** Lets the device with this code in; one another computer approved already is trusted here. Returns what to tell the person. */
export async function addDevice(calls: Pick<typeof api, "cloudApprove" | "cloudTrust">, code: string, says: DeviceSays, t: T): Promise<string> {
  try {
    return t("cloud_approved", { name: (await calls.cloudApprove(code, says)).name });
  } catch (e) {
    // Nobody waits with that code.
    if (e instanceof ApiError && e.status === 404) return t("cloud_trusted", { name: (await calls.cloudTrust(code, says)).name });
    throw e;
  }
}

export function Connected({ view, busy, act, error }: { view: CloudView; busy: boolean; act: Act; error?: ReactNode }) {
  const { t, lang } = useI18n();
  const [code, setCode] = useState("");
  const [strong, setStrong] = useState(false);
  const [asksStrong, setAsksStrong] = useState(false);
  // Only the person ticks it: what the device calls itself may be wrong.
  const [computer, setComputer] = useState(false);
  /** What came of the last code: it stays until the next one is typed. */
  const [added, setAdded] = useState<string | null>(null);
  const online = view.status?.connected === true;
  // Not let in yet: a registration waits ten minutes, then it has to be made again.
  const pending = view.enabled === true && [view.status?.problem, view.problem].includes("waiting");
  const notes = cloudNotes(view, t, lang);
  const clock = clockNote(view, t, lang);
  const others = (view.devices ?? []).filter((d) => !d.me);
  const waiting = others.filter((d) => d.state === "pending").length;
  // Approving and revoking are signed with this computer's key; to stop trusting a device needs none.
  const signs = !keyNote(view, t);

  const add = () =>
    act(async () => {
      setAdded(null);
      try {
        const message = await addDevice(api, code, { strong, computer }, t);
        setAdded(message);
        return message;
      } catch (e) {
        if (/Face ID/.test((e as Error).message)) setAsksStrong(true);
        throw e;
      }
    }).then((ok) => {
      if (!ok) return;
      setCode("");
      setStrong(false);
      setAsksStrong(false);
      setComputer(false);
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
      {clock && (
        <div className="warn cloud-clock" role="alert">
          <strong>{clock.why}</strong>
          <span className="small">{clock.how}</span>
        </div>
      )}
      {view.trustBroken && (
        <div className="warn cloud-clock" role="alert">
          <strong>{t("cloud_trustBroken")}</strong>
          <span className="small">{t("cloud_trustBroken_how")}</span>
        </div>
      )}

      {signs ? (
        <div className="cloud-code">
          <span className="small muted">
            {t("cloud_thisCode", { name: view.name ?? "" })} <InfoTip align="center" text={t("cloud_thisCodeHint")} />
          </span>
          <b className="mono">{view.code}</b>
          {view.keys && <span className="small muted">{t(view.keys === "keychain" ? "cloud_keys_keychain" : "cloud_keys_file")}</span>}
        </div>
      ) : (
        <NoKey view={view} busy={busy} act={act} />
      )}

      {signs && (
        <>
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
            <input className="input mono grow" aria-label={t("cloud_code")} value={code} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} onChange={(e) => (setCode(e.target.value.toUpperCase()), setAdded(null))} />
            <button className="btn primary" disabled={busy || code.replace(/[\s-]/g, "").length !== 16}>
              {t("cloud_approve")}
            </button>
          </form>
          <p className="small cloud-added" role="status">
            {added && `✓ ${added}`}
          </p>
          <label className="check plain">
            <input type="checkbox" checked={computer} onChange={(e) => setComputer(e.target.checked)} />
            <span>
              {t("cloud_computer")}
              <span className="small muted">{t("cloud_computerHint")}</span>
            </span>
          </label>
          {(asksStrong || strong) && (
            <label className="check">
              <input type="checkbox" checked={strong} onChange={(e) => setStrong(e.target.checked)} />
              {t("cloud_strong")}
            </label>
          )}
        </>
      )}
      {/* Here and not at the end: below a list of devices nobody would see what to tick. */}
      {error}

      <h3 className="settings-h">{t("cloud_devices")}</h3>
      {notes.list && (
        <p className="small muted" role="status">
          {notes.list}
        </p>
      )}
      {others.length === 0 && (!view.error || view.listedAt) && <p className="small muted">{t("cloud_noDevices")}</p>}
      <ul className="cloud-devices">
        {others.map((d) => (
          <DeviceRow key={d.kid} device={d} others={others} signs={signs} busy={busy} act={act} />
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

      <h3 className="settings-h">
        {t("cloud_access")} <InfoTip text={t("cloud_accessHint")} />
      </h3>
      <Segmented<AccessLevel>
        label={t("cloud_access")}
        value={view.access ?? "full"}
        onChange={(access) => void act(async () => void (await api.cloudSettings({ access })))}
        options={ACCESS_LEVELS.map((value) => ({ value, label: t(`cloud_access_${value}`) }))}
      />

      <h3 className="settings-h">
        {t("cloud_main")} <InfoTip text={t("cloud_mainHint")} />
      </h3>
      <Segmented<"yes" | "no">
        label={t("cloud_main")}
        value={view.main ? "yes" : "no"}
        onChange={(main) => void act(async () => void (await api.cloudSettings({ main: main === "yes" })))}
        options={[
          { value: "yes", label: t("cloud_main_yes") },
          { value: "no", label: t("cloud_main_no") },
        ]}
      />
      <p className="small muted">{t("cloud_private")}</p>
    </>
  );
}

const nameOf = (d: CloudDevice) => d.trusted?.name ?? d.name;

/** The names of those that go with a device: by this computer's own list when it stops trusting it, by the hub's when it revokes it. */
export function goAlong(what: "untrust" | "revoke", d: CloudDevice, others: CloudDevice[]): string[] {
  const kids = (what === "revoke" ? d.with : d.trusted?.with) ?? [];
  return others.filter((o) => kids.includes(o.kid)).map(nameOf);
}

/** Revokes a device. Returns what to tell the person; an error when the hub was asked and did not do it. */
export async function revokeDevice(calls: Pick<typeof api, "cloudRevoke">, d: CloudDevice, t: T): Promise<string> {
  const name = nameOf(d);
  const r = await calls.cloudRevoke(d.kid);
  if (r.hub) return t("cloud_revoked", { name });
  if (!r.error || r.error.startsWith("The hub cannot be reached")) return t("cloud_revokedHere", { name });
  throw new Error(t("cloud_revokedRefused", { name, why: localError(r.error, t) }));
}

/** What is asked before a device goes, in place of its buttons. "along": the names of those that go with it. */
export function SureOut({ what, along, busy, onYes, onNo }: { what: "untrust" | "revoke"; along: string[]; busy: boolean; onYes: () => void; onNo: () => void }) {
  const { t } = useI18n();
  return (
    <span className="cloud-sure">
      <span className="small grow">
        {t(what === "revoke" ? "cloud_sureRevoke" : "cloud_sureUntrust")}
        {along.length > 0 && <strong className="block">{t(what === "revoke" ? "cloud_revokeWith" : "cloud_untrustWith", { names: along.join(", ") })}</strong>}
      </span>
      <button className="btn tiny danger" disabled={busy} onClick={onYes}>
        {t("cloud_yes")}
      </button>
      <button className="btn tiny" onClick={onNo}>
        {t("cancel")}
      </button>
    </span>
  );
}

function DeviceRow({ device: d, others, signs, busy, act }: { device: CloudDevice; others: CloudDevice[]; signs: boolean; busy: boolean; act: Act }) {
  const { t } = useI18n();
  // Taking a device out asks once more, in place.
  const [sure, setSure] = useState<"untrust" | "revoke" | null>(null);
  const name = nameOf(d);
  const kind = t(d.kind === "node" ? "cloud_kind_node" : d.kind === "browser" ? "cloud_kind_browser" : "cloud_kind_app");
  const state = d.state === "revoked" ? t("cloud_state_revoked") : d.state === "pending" ? t("cloud_state_pending") : d.trusted ? t("cloud_state_trusted") : t("cloud_state_untrusted");
  return (
    <li>
      <span className="grow">
        <b>{name}</b> <span className="small muted">{kind}</span>
        {d.state === "active" && d.trusted && <span className="pill cloud-approved">✓ {t("cloud_state_approved")}</span>}
        <span className="small muted block">
          {state}
          {d.trusted && d.trusted.by !== "you" ? ` · ${t("cloud_by", { name: d.trusted.by })}` : ""}
          {d.trusted?.strong ? " · Face ID" : ""}
        </span>
        {d.trusted?.unconfirmed && d.state === "active" && <span className="small muted block">{t("cloud_unconfirmed")}</span>}
      </span>
      {sure ? (
        <SureOut
          what={sure}
          along={goAlong(sure, d, others)}
          busy={busy}
          onNo={() => setSure(null)}
          onYes={() =>
            void act(async () => {
              setSure(null);
              if (sure === "revoke") return revokeDevice(api, d, t);
              await api.cloudUntrust(d.kid);
              return t("cloud_untrusted", { name });
            })
          }
        />
      ) : (
        <>
          {d.trusted && (
            <button className="btn tiny" disabled={busy} onClick={() => setSure("untrust")}>
              {t("cloud_untrust")}
            </button>
          )}
          {signs && d.state !== "revoked" && (
            <button className="btn tiny danger" disabled={busy} onClick={() => setSure("revoke")}>
              {t("cloud_revoke")}
            </button>
          )}
        </>
      )}
    </li>
  );
}

/**
 * In the header: when another computer manages the project, why nothing starts here by itself; and when some of what
 * another one did is missing, that the board may be behind.
 */
export function LeadNote({ model }: { model: Model }) {
  const { t } = useI18n();
  const lead = model.runners?.lead;
  const missing = (model.runners?.computers ?? []).filter((c) => c.missing).map((c) => computerOf(model, c.id, t)!.name);
  return (
    <>
      {lead && !lead.here && (
        <span className="count lead-note" title={t("cloud_leadNoteHint")}>
          ☁ {lead.name ? t("cloud_leadNote", { name: lead.name }) : t("cloud_leadUnknown")}
        </span>
      )}
      {missing.length > 0 && (
        <span className="count lead-note" role="status" title={t("computer_missingHint", { name: missing.join(", ") })}>
          ⚠ {t("computer_missing", { name: missing.join(", ") })}
        </span>
      )}
    </>
  );
}

/** The other computer a chat or a task is on, and that it is off; "last": the chat has nothing there now. Nothing for this one. */
export function ComputerMark({ model, id, last = false, className = "badge" }: { model: Model; id: string | undefined; last?: boolean; className?: string }) {
  const { t } = useI18n();
  const c = computerOf(model, id, t);
  if (!c) return null;
  return (
    <span className={`${className} computer-mark ${c.off && !last ? "off" : ""}`} title={t(last ? "computer_lastHint" : c.off ? "computer_offHint" : "computer_hint", { name: c.name })}>
      🖥 <span className="ellipsis">{last ? t("computer_last", { name: c.name }) : c.name}</span>
      {c.off && !last && <> · {t("computer_off")}</>}
    </span>
  );
}
