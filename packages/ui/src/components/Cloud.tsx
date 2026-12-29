import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ACCESS_LEVELS, type AccessLevel } from "@aitrack/core";
import { api, ApiError, type CloudDevice, type CloudView, type DeviceSays, type LeadRole } from "../api.ts";
import { useI18n, type Key, type T } from "../i18n.ts";
import { clockNote, cloudNotes, agoText, computerOf, deviceEvents, isOut, keyNote, localError, ranOut, seenNote, vaultState, waitNote, type Model } from "../model.ts";
import { Dialog } from "./Dialogs.tsx";
import { InfoTip, useNow } from "./Info.tsx";
import { Segmented } from "./Settings.tsx";

/** The hub: setting this computer up for it, the devices it trusts, and which computer manages. */
export function CloudDialog({ onClose, onInfo, onProjects, onComputers }: { onClose: () => void; onInfo: (message: string) => void; onProjects: () => void; onComputers: () => void }) {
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
        <>
          <div className="row hub-link">
            <span className="small muted grow">{t("comp_intro")}</span>
            <button className="btn" onClick={onComputers}>
              {t("comp_title")}
            </button>
          </div>
          <div className="row hub-link">
            <span className="small muted grow">{t("hub_intro")}</span>
            <button className="btn" onClick={onProjects}>
              {t("hub_title")}
            </button>
          </div>
        </>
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
    const d = await calls.cloudApprove(code, says);
    return t(d.kind === "vault" ? "cloud_approvedVault" : "cloud_approved", { name: d.name });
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
  const wait = waitNote(view, t, useNow(view.waitsUntil !== undefined && !online));
  const again = (
    <button className={`btn ${wait?.over ? "primary" : "tiny"}`} disabled={busy} onClick={() => void act(async () => void (await api.cloudConnect({ hub: view.hub!, name: view.name! })))}>
      {t("cloud_again")}
    </button>
  );
  const others = (view.devices ?? []).filter((d) => !d.me);
  const here = others.filter((d) => !isOut(d, Date.now()));
  const waiting = others.filter((d) => d.state === "pending" && !ranOut(d, Date.now())).length;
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
        {pending && !wait?.over && again}
        <button className="btn tiny" disabled={busy} onClick={() => void act(async () => void (await api.cloudSettings({ enabled: !view.enabled })))}>
          {t(view.enabled ? "cloud_turnOff" : "cloud_turnOn")}
        </button>
      </div>
      {wait && (
        <div className={`cloud-clock cloud-wait ${wait.over ? "warn" : ""}`} role={wait.over ? "alert" : undefined}>
          <strong>{wait.why}</strong>
          <span className="small">{wait.how}</span>
          {wait.over && again}
        </div>
      )}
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
      <StrangerNote view={view} />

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
      {here.length === 0 && (!view.error || view.listedAt) && <p className="small muted">{t("cloud_noDevices")}</p>}
      {KINDS.map(([title, is]) => {
        // Who is connected first; the others in the order they came.
        const group = here.filter(is).sort((a, b) => Number(b.online === true) - Number(a.online === true));
        // The vault has its place also without a service: there it says what it is and where it is approved.
        const vault = title === "cloud_vaults" && view.listedAt !== undefined;
        return (
          (group.length > 0 || vault) && (
            <section key={title} className="cloud-group">
              <h4>{t(title)}</h4>
              {vault && (
                <>
                  <p className="small" role="status">
                    {t(`cloud_vault_${vaultState(here, Date.now(), Boolean(view.error))}`)}
                  </p>
                  <p className="small muted">{t("cloud_vault_phone")}</p>
                </>
              )}
              <ul className="cloud-devices">
                {group.map((d) => (
                  <DeviceCard key={d.kid} device={d} others={others} seen={seenNote(d, t, lang, Date.now(), view.error ? view.listedAt : undefined)} manages={strangersOf(view).find((s) => s.kid === d.kid)?.projects} listed={Boolean(view.listedAt)} signs={signs} busy={busy} act={act} />
                ))}
              </ul>
            </section>
          )
        );
      })}
      <DeviceActivity devices={others} />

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

/** The devices to warn of. With a damaged list nobody is trusted: what to do then is said once, by that note. */
const strangersOf = (view: CloudView) => (view.trustBroken ? [] : (view.strangers ?? []));

/** A device that is not trusted here manages projects of this computer: what that means, and the two ways out of it. Once revoked it has them until its time runs out. */
export function StrangerNote({ view }: { view: CloudView }) {
  const { t } = useI18n();
  return strangersOf(view).map((s) => (
    <div key={s.kid} className="warn cloud-clock" role="alert">
      <strong>{s.name ? t("cloud_stranger", { name: s.name, projects: s.projects.join(", ") }) : t("cloud_strangerUnknown", { projects: s.projects.join(", ") })}</strong>
      <span className="small">{t(view.devices?.some((d) => d.kid === s.kid && d.state === "revoked") ? "cloud_stranger_out" : "cloud_stranger_how")}</span>
    </div>
  ));
}

const nameOf = (d: CloudDevice) => d.trusted?.name ?? d.name;

/**
 * The names of the computers that stay on the hub when the person only stops trusting a device: it, and those that go
 * with it here. From there they can go on managing projects. "listed": the hub's list was read; without it any may be there.
 */
export function staysOnHub(d: CloudDevice, others: CloudDevice[], listed = true): string[] {
  const goes = [d, ...others.filter((o) => o.kid !== d.kid && d.trusted?.with?.includes(o.kid))];
  const computer = (o: CloudDevice) => o.kind === "node" || o.trusted?.computer || o.trusted?.unconfirmed;
  return goes.filter((o) => computer(o) && (o.state === "active" || (!listed && o.state === "unlisted"))).map(nameOf);
}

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

/**
 * What is asked before a device goes, in place of its buttons. "along": the names of those that go with it. "stays": the
 * computers that would stay on the hub (staysOnHub); "onRevoke" goes on to revoking instead, which asks for itself.
 */
export function SureOut({ what, along, stays = [], busy, onYes, onNo, onRevoke }: { what: "untrust" | "revoke"; along: string[]; stays?: string[]; busy: boolean; onYes: () => void; onNo: () => void; onRevoke?: () => void }) {
  const { t } = useI18n();
  return (
    <span className="cloud-sure">
      <span className="small grow">
        {t(what === "revoke" ? "cloud_sureRevoke" : "cloud_sureUntrust")}
        {along.length > 0 && <strong className="block">{t(what === "revoke" ? "cloud_revokeWith" : "cloud_untrustWith", { names: along.join(", ") })}</strong>}
        {stays.length > 0 && (
          <span className="block">
            {t("cloud_untrustStays", { names: stays.join(", ") })} {t(onRevoke ? "cloud_untrustStays_offer" : "cloud_untrustStays_where")}
          </span>
        )}
      </span>
      {stays.length > 0 && onRevoke && (
        <button className="btn tiny primary" disabled={busy} onClick={onRevoke}>
          {t("cloud_untrustRevoke")}
        </button>
      )}
      <button className="btn tiny danger" disabled={busy} onClick={onYes}>
        {t(stays.length > 0 ? "cloud_untrustOnly" : "cloud_yes")}
      </button>
      <button className="btn tiny" onClick={onNo}>
        {t("cancel")}
      </button>
    </span>
  );
}

/** The devices apart by what they are; one of a kind this version does not know stands with the phones, as before. */
const KINDS: Array<[Key, (d: CloudDevice) => boolean]> = [
  ["cloud_computers", (d) => d.kind === "node"],
  ["cloud_phones", (d) => d.kind !== "node" && d.kind !== "browser" && d.kind !== "vault"],
  ["cloud_browsers", (d) => d.kind === "browser"],
  ["cloud_vaults", (d) => d.kind === "vault"],
];

/** How many lines of the activity are shown until the person asks for all. */
const LINES = 5;
const EVENT_MARK = { approved: "✓", revoked: "✕", ranOut: "⏱", seen: "○" } as const;

/** What happened to the devices: also of those that are out, which have no card above. */
function DeviceActivity({ devices }: { devices: CloudDevice[] }) {
  const { t, lang } = useI18n();
  const [all, setAll] = useState(false);
  const now = Date.now();
  const events = deviceEvents(devices, now);
  if (events.length === 0) return null;
  return (
    <section>
      <h3 className="settings-h">{t("cloud_activity")}</h3>
      <ul className="device-events">
        {(all ? events : events.slice(0, LINES)).map((e) => (
          <li key={`${e.kid} ${e.what}`} className={e.what}>
            <span className="device-event-mark" aria-hidden="true">
              {EVENT_MARK[e.what]}
            </span>
            <span className="grow">
              {t(`cloud_event_${e.what}`, { name: e.name })}
              {e.what === "ranOut" && <span className="small muted block">{t("cloud_ranOut_how")}</span>}
            </span>
            {e.at !== undefined && <span className="small muted">{agoText(e.at, t, lang, now)}</span>}
          </li>
        ))}
      </ul>
      {events.length > LINES && (
        <button className="btn tiny ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("cloud_eventsLess") : t("cloud_eventsAll", { n: events.length })}
        </button>
      )}
    </section>
  );
}

function DeviceIcon({ kind }: { kind: CloudDevice["kind"] }) {
  return (
    <svg className="device-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === "node" ? (
        <>
          <rect x="4" y="4.5" width="16" height="11" rx="1.8" />
          <path d="M2 19h20" />
        </>
      ) : kind === "browser" ? (
        <>
          <rect x="3" y="4.5" width="18" height="15" rx="2" />
          <path d="M3 9h18" />
        </>
      ) : kind === "vault" ? (
        <>
          <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
          <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2" />
        </>
      ) : (
        <>
          <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
          <path d="M11 18.5h2" />
        </>
      )}
    </svg>
  );
}

/** "seen": whether it is connected. "manages": the projects that it manages now, although it is not trusted here. "listed": the hub's list was read. */
function DeviceCard({ device: d, others, seen, manages, listed, signs, busy, act }: { device: CloudDevice; others: CloudDevice[]; seen: ReturnType<typeof seenNote>; manages?: string[]; listed: boolean; signs: boolean; busy: boolean; act: Act }) {
  const { t } = useI18n();
  // Taking a device out asks once more, in place.
  const [sure, setSure] = useState<"untrust" | "revoke" | null>(null);
  const name = nameOf(d);
  const stays = sure === "untrust" ? staysOnHub(d, others, listed) : [];
  const over = ranOut(d, Date.now());
  const state = d.state === "revoked" ? t("cloud_state_revoked") : over ? t("cloud_state_ranOut") : d.state === "pending" ? t("cloud_state_pending") : d.trusted ? t("cloud_state_trusted") : t(d.kind === "vault" ? "cloud_state_vault" : "cloud_state_untrusted");
  return (
    <li className={`device-card ${seen?.on ? "on" : ""} ${sure ? "asks" : ""}`}>
      <span className="row device-top">
        <DeviceIcon kind={d.kind} />
        <span className="spacer" />
        {d.state === "active" && d.trusted && <span className="pill cloud-approved">✓ {t("cloud_state_approved")}</span>}
      </span>
      <span className="grow">
        <b className="device-name">{name}</b>
        {seen && (
          <span className={`block ${seen.on ? "cloud-online" : "small muted"}`}>
            {seen.on && <span className="dot" aria-hidden="true" />}
            {seen.text}
          </span>
        )}
        <span className="small muted block">
          {state}
          {d.trusted?.by && d.trusted.by !== "you" ? ` · ${t("cloud_by", { name: d.trusted.by })}` : ""}
          {d.trusted?.strong ? ` · ${t("cloud_strongKey")}` : ""}
        </span>
        {over && <span className="small muted block">{t("cloud_ranOut_how")}</span>}
        {d.trusted?.unconfirmed && d.state === "active" && <span className="small muted block">{t("cloud_unconfirmed")}</span>}
        {manages && <span className="small warn-text block">⚠ {t("cloud_managesNow", { projects: manages.join(", ") })}</span>}
      </span>
      {sure ? (
        <SureOut
          what={sure}
          along={goAlong(sure, d, others)}
          stays={stays}
          onRevoke={signs && d.state !== "revoked" ? () => setSure("revoke") : undefined}
          busy={busy}
          onNo={() => setSure(null)}
          onYes={() =>
            void act(async () => {
              setSure(null);
              if (sure === "revoke") return revokeDevice(api, d, t);
              await api.cloudUntrust(d.kid);
              return t(stays.length > 0 ? "cloud_untrustedStays" : "cloud_untrusted", { name });
            })
          }
        />
      ) : (
        <span className="row device-acts">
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
        </span>
      )}
    </li>
  );
}

/**
 * In the header: when another computer manages the project, why nothing starts here by itself; when that one is not trusted
 * here, a warning that opens the devices, where the person can end it; and when some of what another one did is missing,
 * that the board may be behind.
 */
export function LeadNote({ model, onOpen }: { model: Model; onOpen: () => void }) {
  const { t } = useI18n();
  const lead = model.runners?.lead;
  const missing = (model.runners?.computers ?? []).filter((c) => c.missing).map((c) => computerOf(model, c.id, t)!.name);
  return (
    <>
      {lead?.untrusted && (
        <button className="count needs-you lead-stranger" title={t("cloud_leadStrangerHint")} onClick={onOpen}>
          ⚠ <span className="ellipsis">{lead.name ? t("cloud_leadStranger", { name: lead.name }) : t("cloud_leadStrangerUnknown")}</span>
        </button>
      )}
      {lead && !lead.here && !lead.untrusted && (
        <span className="count lead-note" title={`${t("cloud_leadNoteHint")} ${lead.returns ? t("cloud_leadReturns") : lead.name ? t("cloud_leadStays", { name: lead.name }) : ""}`.trim()}>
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
