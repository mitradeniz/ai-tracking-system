/**
 * What the phone gets of a project's information, and "project.refresh", which has it collected again
 * (docs/cloud/protocol.md, "What a project is made of"). The form is packages/core/src/phone-info.ts.
 */

import { PHONE_INFO_LIMITS as L, PhoneInfoSchema, type PhoneInfo, type ProjectInfo } from "@aitrack/core";
import type { ProjectInfos } from "../project-info/index.ts";
import type { NodeActions } from "./node.ts";
import { Refusal } from "./tasks.ts";
import { HIDDEN, words } from "./words.ts";

/** After it was collected, by whoever: for so long a phone does not have it collected again. */
export const REFRESH_PAUSE_MS = 60_000;

/** Whether a word is an address on the net: "https://…", "git@host:…", "host.org/owner/name". Not "Node.js/Express". */
function isAddress(word: string): boolean {
  if (word.includes("://")) return true;
  const [host, ...rest] = word.replace(/^[^\w@]+/, "").split("/");
  if (/\w@[\w.-]+:/.test(host!)) return true;
  return rest.length > 1 && /^[\w.-]+\.[a-z]{2,}(?::\d+)?$/i.test(host!) && !/\.(?:js|ts|net)$/i.test(host!);
}

/** A Go module goes by its address: "github.com/owner/name/part". */
const isModule = (name: string) => /^[^/@]+\.[^/]+\//.test(name);

/**
 * The information as it goes out: each field is named here, so one that comes later stays on the computer until somebody
 * lets it out. Left out are the repository's address, the scripts behind the commands and which file said what. The
 * texts were cleaned when they were read; here they are once more, and the project's own address goes from them.
 */
export function infoDoc(info: ProjectInfo): PhoneInfo {
  const own = info.runs.repo?.toLowerCase();
  // "github.com/owner/name", and "owner/name" as many a text has it.
  const named = own && [own, own.slice(own.indexOf("/") + 1)];
  /** Somebody's words. */
  const text = (value: string | undefined, max: number = L.name): string | undefined => {
    const clean = words(value, 4000).text.split(/\s+/);
    const said = clean.map((w) => (isAddress(w) || (named && named.some((n) => w.toLowerCase().includes(n))) ? HIDDEN : w));
    return words(said.join(" "), max).text || undefined;
  };
  /** A folder or file of the project, or a name as package managers have it: whole, or not at all. */
  const place = (value: string | undefined): string | undefined => {
    if (!value || value.length > L.name || (own && value.toLowerCase().includes(own))) return undefined;
    const w = words(value, L.name);
    return w.whole ? value : undefined;
  };
  let more = info.more === true;
  /** At most so many of a list, each made anew; one without the name it goes by is left out. */
  const few = <T, D>(all: T[], most: number, make: (x: T) => D | undefined): D[] => {
    const made = all.slice(0, most).flatMap((x) => make(x) ?? []);
    if (made.length < all.length) more = true;
    return made;
  };
  const texts = (all: string[] | undefined) => (all ?? []).slice(0, L.few).flatMap((x) => text(x) ?? []);
  const some = (key: "branches" | "tags" | "cron", all: string[] | undefined) => {
    const list = texts(all);
    return list.length ? { [key]: list } : {};
  };

  const about = text(info.about, L.about);
  const doc = {
    v: 1,
    at: info.at,
    ...(about && { about }),
    tech: few(info.tech, L.tech, (t) => {
      const name = place(t.name);
      return name && { kind: t.kind, name, versions: texts(t.versions) };
    }),
    parts: few(info.parts, L.parts, (p) => {
      const at = place(p.path);
      // A Go module is named by its address.
      const name = p.name && !isModule(p.name) ? place(p.name) : undefined;
      const about = text(p.about, L.about);
      return at && { path: at, ...(name && { name }), ...(about && { about }), uses: texts(p.uses) };
    }),
    commands: few(info.commands, L.commands, (c) => {
      const [command, at] = [text(c.command), place(c.in)];
      // Without its folder it would be another command.
      return command && (at || !c.in) ? { kind: c.kind, command, ...(at && { in: at }), ...(c.usual && { usual: true }) } : undefined;
    }),
    ci: {
      workflows: few(info.ci.workflows, L.workflows, (w) => {
        const name = text(w.name);
        return (
          name && {
            name,
            on: few(w.on, L.events, (e) => {
              const event = text(e.event);
              return event && { event, ...some("branches", e.branches), ...some("tags", e.tags), ...some("cron", e.cron) };
            }),
            jobs: few(w.jobs, L.jobs, (j) => {
              const name = text(j.name);
              return name && { name, kinds: j.kinds };
            }),
          }
        );
      }),
      others: texts(info.ci.others),
    },
    runs: {
      ...(info.runs.problem && { problem: info.runs.problem }),
      ...(info.runs.at && { at: info.runs.at }),
      branches: few(info.runs.branches, 2, (b) => {
        const name = text(b.name);
        const results = few(b.results, L.results, (r) => {
          const workflow = text(r.workflow);
          return workflow && { workflow, result: r.result, at: r.at };
        });
        return name && { name, ...(b.main && { main: true }), ...(b.current && { current: true }), results };
      }),
    },
    problems: few(info.problems, L.problems, (p) => {
      const file = place(p.file);
      return file && { file, why: p.why };
    }),
  };
  // By the form, so that nothing goes out that it does not name and nothing is longer than it says.
  return PhoneInfoSchema.parse({ ...doc, ...(more && { more }) });
}

/** What the node needs of the app for both. */
export function infoActions(infos: Pick<ProjectInfos, "state" | "update" | "settled" | "going">, now = () => Date.now()): Required<Pick<NodeActions, "info" | "refresh">> {
  return {
    async info(key) {
      const { info } = await infos.state(key);
      return info && infoDoc(info);
    },
    async refresh(key) {
      // One that goes on is joined: nothing is waited for between this look and "update".
      if (!infos.going().includes(key)) {
        const { info, failed } = await infos.state(key);
        // A clock that was put back does not hold it up.
        const ago = (at: string | undefined) => (at ? now() - Date.parse(at) : -1);
        if ([info?.at, failed?.at].some((at) => ago(at) >= 0 && ago(at) < REFRESH_PAUSE_MS)) throw new Refusal("busy", "it was collected a moment ago: ask again in a minute");
        if (infos.going().some((other) => other !== key)) throw new Refusal("busy", "another project's information is being collected: ask again in a moment");
      }
      await infos.update(key);
      await infos.settled(key);
      const after = await infos.state(key);
      if (after.failed) throw new Refusal(after.failed.why, "the project's information could not be collected");
      return "the project's information was collected";
    },
  };
}
