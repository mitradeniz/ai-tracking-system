import type { ActionBy, ActionLogEntry, ActionRequest } from "./api.ts";
import type { Key, T } from "./i18n.ts";
import { ACCESS, chatChange } from "./settingsChanges.ts";

const ACTIONS = ["open", "folder", "add-chat", "set-chat", "cowork", "dispatch", "remove"];

/** What an action is called; a chat can ask for anything, and what there is not is shown as it asked. */
export const actionName = (action: string, t: T): string => (ACTIONS.includes(action) ? t(`ca_do_${action}` as Key) : `“${action}”`);

/** The chat's project, and the computer it is on when that is another one. */
export const whereBy = ({ project, computer }: Pick<ActionBy, "project" | "computer">, t: T): string => (computer ? t("ca_on", { project, computer: computer.name }) : project);

/** What happens when the person approves it. */
export function requestText({ action, args }: Pick<ActionRequest, "action" | "args">, t: T): string {
  if (action === "dispatch") return t(args.auto === "on" ? "ca_ask_dispatchOn" : "ca_ask_dispatchOff");
  if (action === "open" || action === "folder") return t(`ca_ask_${action}`, { path: args.folder ?? "" });
  return action === "cowork" ? t(args.changes?.length ? "ca_ask_coworkWith" : "ca_ask_cowork") : action === "remove" ? t("ca_ask_remove") : action;
}

/** Why something was refused, as packages/server/src/chat-actions.ts says it. */
const REFUSALS: Array<[RegExp, Key]> = [
  [/is not something a chat can do/, "ca_no_action"],
  [/^The person has not allowed chats/, "ca_no_project"],
  [/^The computer that asked for this/, "ca_no_computer"],
  [/^A chat cannot set/, "ca_no_setting"],
  [/^It did not show which chat it is/, "ca_no_chat"],
  [/^The person said no to this/, "ca_no_again"],
  [/^The person locked|is locked by the person|the person's to choose/, "ca_no_locked"],
  [/^This folder|^There is no such folder/, "ca_no_folder"],
  [/in the last hour|requests wait for the person already/, "ca_no_many"],
];

/** The rest of what is written down about it, in the person's language where there are words for it. */
export function logDetail({ outcome, action, detail }: Pick<ActionLogEntry, "outcome" | "action" | "detail">, t: T): string {
  if (!detail) return "";
  if (outcome === "refused" || outcome === "failed") {
    const known = REFUSALS.find(([text]) => text.test(detail));
    return known ? t(known[1]) : detail;
  }
  if (action === "dispatch") return t(detail === "on" ? "chg_on" : "chg_off");
  if (action !== "add-chat" && action !== "set-chat") return detail;
  return detail
    .split("; ")
    .map((part) => {
      const made = /^(.+): (?:run by hand|(.+), access (readonly|edit|full))$/s.exec(part);
      if (made) return `${made[1]}: ${made[2] ? `${made[2]}, ${t("run_access")}: ${t(ACCESS[made[3]!]!)}` : t("run_manual")}`;
      const m = /^([^:]+): (.+)$/s.exec(part);
      return m ? `${m[1]}: ${m[2]!.split(", ").map((x) => chatChange(x, t) ?? x).join(", ")}` : part;
    })
    .join("; ");
}
