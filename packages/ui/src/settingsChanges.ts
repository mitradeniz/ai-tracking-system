import type { Key, translator } from "./i18n.ts";
import { CLI_NAME } from "./components/NewProject.tsx";

type T = ReturnType<typeof translator>;

/** A change of a setting, for the person to read. */
export interface ShownChange {
  /** The chat it is about; none: the project or its manager. */
  chat?: string;
  what: string;
  /** Made on the phone, with its fingerprint key. */
  phone: boolean;
}

/** Switches of the project and its manager, as the tracker writes them down (packages/server/src/http.ts). */
const SWITCHES: Record<string, Key> = {
  "automatic dispatch": "run_auto",
  "saving mode": "save_mode",
  "approving finished tasks": "chg_approve",
  "full automation": "chg_fullAuto",
  "merging green PRs": "chg_merge",
  "full authority": "chg_authority",
  "continuing stopped tasks": "chg_resume",
  "closing the Terminal window of a finished task": "chg_closeDone",
};
const CHATS: Record<string, Key> = {
  "only the person": "mgr_chats_never",
  "the manager when the person asks": "mgr_chats_asked",
  "the manager, also on its own when the work needs it": "mgr_chats_auto",
};
export const ACCESS: Record<string, Key> = { readonly: "run_access_readonly", edit: "chg_access_edit", full: "run_access_full" };
const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
const LOCKS = new Set(["model", "effort", "access", "steps", "terminal", "session"]);

/** A word of one of these lists in the person's language; one they do not have stays as it is. */
const said = (words: Record<string, Key>, word: string, t: T) => (Object.hasOwn(words, word) ? t(words[word]!) : word);

function ofProject(text: string, t: T): string | undefined {
  let m = /^finished work reviewed by the (person|manager)$/.exec(text);
  if (m) return `${t("mgr_reviewWho")}: ${t(m[1] === "person" ? "mgr_reviewMe" : "mgr_reviewManager")}`;
  m = /^adding and removing chats: (.+)$/.exec(text);
  if (m) return `${t("mgr_chatsWho")}: ${said(CHATS, m[1]!, t)}`;
  m = /^at once (\d+) → (\d+)$/.exec(text);
  if (m) return `${t("run_maxConcurrent")}: ${m[1]} → ${m[2]}`;
  m = /^(.+) (on|off)(?:: the tracker does it)?$/.exec(text);
  if (m && Object.hasOwn(SWITCHES, m[1]!)) return `${t(SWITCHES[m[1]!]!)}: ${t(m[2] === "on" ? "chg_on" : "chg_off")}`;
  return undefined;
}

/** One setting of a chat; undefined: not one there are words for. */
export function chatChange(text: string, t: T): string | undefined {
  if (text === "a new conversation for each task") return `${t("run_session")}: ${t("run_session_perTask")}`;
  if (text === "one conversation for its tasks") return `${t("run_session")}: ${t("run_session_keep")}`;
  if (text === "runs in a Terminal window") return t("chg_inWindow");
  if (text === "runs in the background") return t("chg_inBackground");
  let m = /^locked settings (.+) \(yours only\)$/.exec(text);
  if (m) return `${t("chg_locks")}: ${m[1] === "none" ? t("chg_noLocks") : m[1]!.split(", ").map((f) => (LOCKS.has(f) ? t(`lock_${f}` as Key) : f)).join(", ")}`;
  m = /^(CLI|model|effort|access) (.+) → (.+)$/.exec(text);
  if (!m) return undefined;
  const [name, value] = {
    CLI: ["run_provider", (v: string) => (v === "manual" ? t("run_manual") : v === "custom" ? t("run_custom") : (CLI_NAME[v] ?? v))],
    model: ["run_model", (v: string) => (v === "default" ? t("run_modelDefault") : v)],
    effort: ["run_effort", (v: string) => (v === "default" ? t("run_modelDefault") : EFFORTS.has(v) ? t(`effort_${v}` as Key) : v)],
    access: ["run_access", (v: string) => said(ACCESS, v, t)],
  }[m[1] as "CLI" | "model" | "effort" | "access"] as [Key, (v: string) => string];
  return `${t(name)}: ${value(m[2]!)} → ${value(m[3]!)}`;
}

/**
 * A change as the tracker wrote it down for the manager, in the person's language. One that this version has no words for
 * is shown as it was written.
 */
export function shownChange(text: string, t: T): ShownChange {
  // Only at the end, where the tracker puts it (packages/server/src/cloud/tasks.ts).
  const plain = text.replace(/ \(from the phone, confirmed there\)$/, "");
  const phone = plain !== text;
  const project = ofProject(plain, t);
  if (project) return { what: project, phone };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]{0,79}): (.+)$/s.exec(plain);
  return m ? { chat: m[1]!, what: chatChange(m[2]!, t) ?? m[2]!, phone } : { what: plain, phone };
}
