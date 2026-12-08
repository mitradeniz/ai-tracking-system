import { useState } from "react";
import { api, LOCK_FIELDS, type ChatRunner, type DetectedProvider, type LockField, type RunnerProvider } from "../api.ts";
import { useI18n, type Key } from "../i18n.ts";
import { localError, PROVIDER_LABEL, type Model } from "../model.ts";
import { InfoTip } from "./Info.tsx";
import { ModelPicker, templateText } from "./Runners.tsx";

/** The CLIs a new chat can run with. */
const CLIS: RunnerProvider[] = ["claude", "codex", "copilot", "antigravity", "cursor", "deepseek"];
const START: ChatRunner = { provider: "claude", access: "edit", session: "keep", unattended: false, network: false };

/** A chat's settings without what belongs to that one chat: its folder and its conversation. */
function withoutOwn(r: ChatRunner): ChatRunner {
  const { workdir: _w, sessionId: _s, sessionProvider: _p, ...rest } = r;
  return rest as ChatRunner;
}

/**
 * How new chats start, set in advance: CLI, model, thinking level, access, Terminal window,
 * conversations, plan approval and locks — for this project or for all projects. Used for chats the
 * person adds, chats the manager adds and the chats of a new project that run themselves.
 */
export function NewChatSettings({
  model,
  providers,
  onInfo,
  onError,
}: {
  model: Model;
  providers: DetectedProvider[] | null;
  onInfo: (m: string) => void;
  onError: (m: string) => void;
}) {
  const { t } = useI18n();
  const key = model.detail.key;
  const settings = model.runners?.settings;
  const templates = { project: settings?.newChat, all: settings?.newChatAll };
  const [scope, setScope] = useState<"project" | "all">(templates.project || !templates.all ? "project" : "all");
  const [form, setForm] = useState<ChatRunner>(() => templates[scope] ?? START);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ChatRunner>) => setForm((f) => ({ ...f, ...patch }));
  const p = form.provider;
  const found = providers?.find((x) => x.id === p);
  const locks = form.locks ?? [];
  const chats = (model.detail.project?.agents ?? []).filter((a) => settings?.chats[a.id] && settings.chats[a.id]!.provider !== "manual");

  const pick = (next: "project" | "all") => {
    setScope(next);
    setForm(templates[next] ?? START);
  };
  const save = async (runner: ChatRunner | null) => {
    setBusy(true);
    try {
      await api.saveNewChat(key, scope, runner);
      onInfo(t(runner ? (scope === "all" ? "run_newChatSavedAll" : "run_newChatSaved") : "run_newChatCleared"));
      if (!runner) setForm(START);
    } catch (e) {
      onError(localError((e as Error).message, t));
    } finally {
      setBusy(false);
    }
  };
  const toggleLock = (f: LockField) => {
    const next = LOCK_FIELDS.filter((x) => (x === f ? !locks.includes(f) : locks.includes(x)));
    set({ locks: next.length ? next : undefined });
  };

  return (
    <details className="more new-chat-settings">
      <summary>
        {t("run_newChat")}
        <span className="small muted">
          {" · "}
          {templates.project ? t("run_newChatProject") : templates.all ? t("run_newChatAll") : t("run_newChatNone")}
        </span>
      </summary>
      <p className="small muted">{t("run_newChatHint")}</p>

      <div className="segmented" role="radiogroup" aria-label={t("run_newChat")}>
        {(["project", "all"] as const).map((s) => (
          <button key={s} role="radio" aria-checked={scope === s} onClick={() => pick(s)}>
            {templates[s] && <span className="dot ok" aria-hidden="true" />}
            {t(s === "project" ? "run_newChatProject" : "run_newChatAll")}
          </button>
        ))}
      </div>
      <div className="small">
        <strong>{t("run_newChatSavedNow")}:</strong> {templates[scope] ? templateText(templates[scope]!, t) : <span className="muted">{t("run_newChatNone")}</span>}
        {scope === "project" && !templates.project && templates.all && <span className="muted"> · {t("run_newChatFromAll")}</span>}
      </div>

      {chats.length > 0 && (
        <div className="row wrap new-chat-from">
          <label htmlFor="nc-from" className="small">
            {t("run_newChatFrom")}
          </label>
          <select
            id="nc-from"
            className="input"
            value=""
            onChange={(e) => {
              const r = settings?.chats[e.target.value];
              if (r) setForm(withoutOwn(r));
            }}
          >
            <option value="">{t("run_newChatPick")}</option>
            {chats.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {PROVIDER_LABEL[settings!.chats[a.id]!.provider]}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="field">
        <label htmlFor="nc-cli">{t("run_provider")}</label>
        <select
          id="nc-cli"
          className="input"
          value={p}
          onChange={(e) => {
            const provider = e.target.value as RunnerProvider;
            // A model and its thinking level belong to one CLI; a Terminal window is Claude Code's.
            set({ provider, model: undefined, effort: undefined, ...(provider !== "claude" && { terminal: undefined }) });
          }}
        >
          {CLIS.map((id) => (
            <option key={id} value={id}>
              {PROVIDER_LABEL[id]}
              {providers && !providers.find((x) => x.id === id)?.path ? ` (${t("run_newChatNotFound")})` : ""}
            </option>
          ))}
        </select>
      </div>
      <ModelPicker provider={found} fallback={p} form={form} set={set} />
      <div className="field">
        <label>
          {t("run_access")} <InfoTip text={t("info_access")} />
        </label>
        <div className="segmented" role="radiogroup" aria-label={t("run_access")}>
          {(["readonly", "edit", "full"] as const).map((a) => (
            <button key={a} role="radio" aria-checked={form.access === a} onClick={() => set({ access: a })}>
              {t(`run_access_${a}` as Key)}
            </button>
          ))}
        </div>
      </div>
      {p === "claude" && (
        <label className="check plain">
          <input type="checkbox" checked={form.terminal === true} onChange={(e) => set({ terminal: e.target.checked || undefined })} />
          {t("run_terminal")}
        </label>
      )}
      <div className="field">
        <label>
          {t("run_session")} <InfoTip text={t("info_session")} />
        </label>
        <div className="segmented" role="radiogroup" aria-label={t("run_session")}>
          {(["keep", "perTask"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={form.session === m} onClick={() => set({ session: m })}>
              {t(`run_session_${m}` as Key)}
            </button>
          ))}
        </div>
      </div>
      <label className="check plain">
        <input type="checkbox" checked={form.unattended} onChange={(e) => set({ unattended: e.target.checked })} />
        {t("run_unattended")}
      </label>
      <div className="field">
        <label>
          {t("run_newChatLocked")} <InfoTip text={t("run_lockFieldsHint")} />
        </label>
        <div className="row wrap new-chat-locks">
          {LOCK_FIELDS.map((f) => (
            <label key={f} className="check plain">
              <input type="checkbox" checked={locks.includes(f)} onChange={() => toggleLock(f)} />
              {t(`lock_${f}` as Key)}
            </label>
          ))}
        </div>
      </div>
      <div className="row">
        <span className="spacer" />
        {templates[scope] && (
          <button className="btn ghost small" disabled={busy} onClick={() => void save(null)}>
            {t("run_newChatClear")}
          </button>
        )}
        <button className="btn small" disabled={busy || (Boolean(form.model) && /\s/.test(form.model!) && !/\(.+\)$/.test(form.model!))} onClick={() => void save(form)}>
          {t("run_newChatUse")}
        </button>
      </div>
    </details>
  );
}
