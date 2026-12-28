/**
 * What the chats prepared on this computer, as the phone shows it (docs/cloud/protocol.md, "What a chat prepared"), and
 * what the person says to it there. A phone shows all of what is approved or cannot approve it.
 */

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { REQUEST_LIMITS, REQUESTS, shownRequest, takesDecisions, type CommandAction, type DecideArgs, type PhoneRequest, type PhoneRequests, type RequestAction } from "@aitrack/core";
import type { ActionRequest, ChatActions } from "../chat-actions.ts";
import { Refusal } from "./tasks.ts";
import { words } from "./words.ts";

/** The document of a computer, in each project it has a request about. (The hub takes no capital letters in a name, and at most 40.) */
export const requestsName = (kid: string): string => `${REQUESTS}${createHash("sha256").update(kid).digest("hex").slice(0, 32)}`;

/** What a font leaves out, turns around or shows as a plain space: a folder with that in its name is not what it looks like. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|[^\S ]|^ | $| {2}/u;

/**
 * A folder of this computer, whole. Nowhere else does a document say where files are (words.ts), but whoever approves
 * a folder has to see which. The home folder is "~": its name is mostly the person's.
 */
function folderText(folder: string, home: string): { text: string; whole: boolean } {
  const text = folder === home ? "~" : folder.startsWith(home + path.sep) ? `~${folder.slice(home.length)}` : folder;
  return UNSEEN.test(text) || text.length > REQUEST_LIMITS.folder ? { text: "", whole: false } : { text, whole: true };
}

/** As the folders of requests are written: without links on the way. */
const homeHere = (): string => {
  try {
    return realpathSync.native(homedir());
  } catch {
    return homedir();
  }
};

/** A request as the phone shows it. The same request gives the same entry. */
export function phoneRequest(r: ActionRequest, allow: readonly CommandAction[], home = homeHere()): PhoneRequest {
  let whole = true;
  const all = (value: string | undefined, max: number): string => {
    const w = words(value, max);
    whole &&= w.whole;
    return w.text;
  };
  const { by, action, target, args } = r;
  const entry: PhoneRequest = {
    id: r.id,
    at: r.at,
    action: action as RequestAction,
    by: { chat: by.chat, name: all(by.name, REQUEST_LIMITS.name), project: all(by.project, REQUEST_LIMITS.name), ...(by.computer && { computer: all(by.computer.name, REQUEST_LIMITS.name) }) },
  };
  if (target.key === undefined) entry.hub = target.hub!;
  else entry.project = all(target.name, REQUEST_LIMITS.name);
  if (args.folder !== undefined) {
    const f = folderText(args.folder, home);
    whole &&= f.whole;
    if (f.text) entry.folder = f.text;
  }
  if (args.auto) entry.auto = args.auto;
  if (args.changes?.length) {
    const lines = args.changes.reduce((n, c) => n + (c.allowedPaths?.length ?? 0) + (c.dependsOn?.length ?? 0), 0);
    if (args.changes.length > REQUEST_LIMITS.changes || lines > REQUEST_LIMITS.lines) whole = false;
    else {
      const texts = (list: string[]) => list.map((x) => all(x, REQUEST_LIMITS.path));
      entry.changes = args.changes.map((c) => ({
        id: all(c.id, 80),
        ...(c.allowedPaths?.length && { allowedPaths: texts(c.allowedPaths) }),
        ...(c.dependsOn?.length && { dependsOn: texts(c.dependsOn) }),
        ...(c.mainOnly && { mainOnly: true as const }),
      }));
    }
  }
  const why = words(r.why, REQUEST_LIMITS.why).text;
  if (why) entry.why = why;
  if (Buffer.byteLength(JSON.stringify(entry)) > REQUEST_LIMITS.bytes) {
    whole = false;
    delete entry.changes;
  }
  if (!whole) entry.cut = true;
  else if (takesDecisions(allow)) entry.can = ["request.decide"];
  return entry;
}

/** Whether the devices are told about a project, by its id on the hub. */
type Told = (project: string) => boolean;

export interface RequestsHere {
  /**
   * What waits, by the project of the document it goes in: one of "own", which are open here and go to the hub. Nothing is
   * written about a project that is not open here, as this computer would count as one that shares it: a request to open one
   * goes in the project of the chat that asks, or in the first there is. Without one it waits at this computer only.
   */
  docs(own: readonly string[], allow: readonly CommandAction[], told: Told): Map<string, PhoneRequests>;
  /** The person's word on one that came with a project's document, when it is still the one they saw. */
  decide(project: string, args: DecideArgs, told: Told): Promise<string>;
}

/** "hubOf": a project's id on the hub by its key here. */
export function requestsHere(chats: Pick<ChatActions, "open" | "decide">, hubOf: (key: string) => string | undefined, home?: string): RequestsHere {
  return {
    docs(own, allow, told) {
      const out = new Map<string, PhoneRequests>();
      for (const r of chats.open()) {
        const asks = hubOf(r.by.key);
        const place = r.target.key !== undefined ? hubOf(r.target.key) : !told(r.target.hub!) ? undefined : asks !== undefined && own.includes(asks) ? asks : own[0];
        if (place === undefined || !own.includes(place)) continue;
        const doc = out.get(place) ?? { v: 1, requests: [] };
        out.set(place, doc);
        if (doc.requests.length < REQUEST_LIMITS.requests) doc.requests.push(phoneRequest(r, allow, home));
      }
      return out;
    },
    async decide(project, { approve, shown }, told) {
      const r = chats.open().find((x) => x.id === shown.id);
      if (!r || !(r.target.key === undefined ? told(r.target.hub!) : hubOf(r.target.key) === project)) throw new Refusal("gone", "this request is not open any more");
      const now = phoneRequest(r, ["request.decide"], home);
      if (!now.can) throw new Refusal("refused", "not all of this request can be shown on a phone: decide it at the computer");
      if (!isDeepStrictEqual(shownRequest(now), shown)) throw new Refusal("gone", "this request is not the one that was shown");
      // Nothing is waited for between the look and this: what is decided is what was looked at.
      await chats.decide(r.id, approve);
      return approve ? "approved and done" : "declined";
    },
  };
}
