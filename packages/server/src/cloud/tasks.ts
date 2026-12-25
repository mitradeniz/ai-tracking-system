/**
 * The commands of the phone's task screen (docs/cloud/protocol.md, "The task screen"), done with the
 * app's own functions, so an answer from the phone follows the same rules as one from the desktop app.
 *
 * What a chat wrote is not trusted here: an option is picked in a Terminal window only when the app reads
 * that question in the window itself, and no text, whoever wrote it, picks one.
 */

import {
  asksStatus,
  choiceMessage,
  handsToManager,
  windowAnswer,
  withinAccess,
  wordsMessage,
  type AccessArgs,
  type AccessLevel,
  type NotTaken,
  type ResultCode,
  type TaskCommandArgs,
  type TaskView,
} from "@aitrack/core";
import { HttpError, type ProjectManager } from "../manager.ts";
import { ControlError, type PersonKey, type RunManager } from "../runners/runs.ts";
import { asRemoteMessage } from "../runners/terminal.ts";
import { Lanes } from "./lanes.ts";
import { asksForRight, atWorkOn, canStart, chatBusy, inWindow, notForManager, runsElsewhere, takesReply, waitingNow, type BoardState } from "./board.ts";

/** A command that is not done, with why for the phone to say in its own language. */
export class Refusal extends Error {
  constructor(
    readonly code: ResultCode,
    message: string,
    /** The chat that has the task is on this computer: no other one has what is "gone" here. */
    readonly here = false,
  ) {
    super(message);
  }
}

/** A task another computer sent is not begun here: why, for its app to say. */
export class NotTakenError extends Refusal {
  constructor(why: NotTaken, until?: number) {
    super("busy", JSON.stringify({ why, ...(until !== undefined && { until: new Date(until).toISOString() }) }));
  }
}

export interface TaskActions {
  /** The chat that has the task, or that it is planned for: what goes to one chat goes there one after the other. Left out: not known. */
  chat?(key: string, task: string): string | undefined;
  /**
   * Writes to the task's chat as the person. "strong", here and below: the key asked for the person when it
   * signed. Without it the words are marked so for the manager, and answer no question about a right.
   */
  reply(key: string, task: string, text: string, strong: boolean): Promise<string>;
  /** Answers what waits for the person. */
  answer(key: string, args: TaskCommandArgs<"task.answer">, strong: boolean): Promise<string>;
  /**
   * The manager of the project answers from the computer that manages it: plain questions only, whatever it sends. The
   * caller has checked that it comes from that computer.
   */
  decide(key: string, args: TaskCommandArgs<"task.answer">): Promise<string>;
  /** Brings the Terminal window of the task's chat to the front. */
  show(key: string, task: string): Promise<string>;
  /** Holds the task back until a time, or lets it go. */
  later(key: string, args: TaskCommandArgs<"task.later">, strong: boolean): Promise<string>;
  /** Stops the chat of this task, and no other. */
  stop(key: string, task: string): Promise<string>;
  /** Sets how much a chat may do on this computer. The caller has checked that the key asked for the person. */
  access(key: string, args: AccessArgs): Promise<string>;
}

interface App {
  manager: Pick<ProjectManager, "context" | "addEvent" | "setIssueStates">;
  runs: Pick<RunManager, "reply" | "start" | "answerWindow" | "showWindow" | "holdUntil" | "stop" | "terminals" | "saveChat" | "store" | "isBusy">;
  /** What the board for the phone is made from. */
  state: (key: string) => BoardState;
  /** Notes what the person changed in the settings, where the changes made in the app are. */
  changed: (key: string, lines: string[]) => void;
  /** The most the person lets another device set a chat here to (here.ts). Left out: anything. */
  limit?: () => Promise<AccessLevel>;
}

/** An error of the app, with the code its status stands for here. */
const coded = (e: unknown, codes: Record<number, ResultCode>): unknown => {
  const code = e instanceof HttpError ? codes[e.status] : undefined;
  return code ? new Refusal(code, (e as Error).message) : e;
};

export function taskActions({ manager, runs, state, changed, limit }: App): TaskActions {
  const viewOf = (key: string, task: string): TaskView => {
    const view = manager.context(key).board.byId.get(task);
    if (!view) throw new Refusal("gone", `there is no task ${task} here`);
    return view;
  };
  /** The chat that has the task, which may not be the one it was planned for. */
  const chatOf = (view: TaskView) => view.runtime.agent ?? view.task.agent;
  const free = (key: string, agent: string) => {
    if (chatBusy(state(key).runners, agent)) throw new Refusal("busy", `${agent} is at work, or its Terminal window asks something`);
  };
  /**
   * The text as words for the chat, whether it runs in a window or in the background: nothing in it is a command
   * of the chat's CLI. Refused with the app's mark for an option of a Terminal window: only the app picks one.
   */
  const plain = (text: string) => {
    if (windowAnswer(text) !== undefined) throw new Refusal("refused", "a text cannot pick an option in a Terminal window: answer it at the computer");
    const words = asRemoteMessage(text);
    if (!words) throw new Refusal("invalid", "nothing to send");
    return words;
  };

  /**
   * A chat that asks for a right in the background goes on with a "yes" in any words, about any of its tasks.
   * So while it asks, words need the key its options need, also when the manager may give that right by itself.
   * (Refused steps stay refused whatever is written, and a Terminal window that asks takes no words.)
   */
  const mayWrite = (key: string, agent: string, strong: boolean) => {
    if (!strong && asksForRight(state(key), agent)) throw new Refusal("strong", `${agent} asks for a right: answer it at the computer, or with a key that asks for the person (Face ID, fingerprint)`);
  };
  const personKey = (strong: boolean) => (strong ? "strong" : "everyday") as PersonKey;

  /**
   * To the chat, as from the desktop app: it goes on with the text, or a failed task starts again with it.
   * "option": the words are one the chat gave.
   */
  const deliver = async (key: string, view: TaskView, words: string, person: PersonKey, option = false): Promise<void> => {
    const agent = chatOf(view);
    const text = plain(words);
    const { runners } = state(key);
    const again = view.status === "failed" && !takesReply(runners, view) && canStart(runners, view);
    if (!again) free(key, agent);
    const run = again ? await runs.start(key, view.task.id, undefined, { extra: text, person }) : await runs.reply(key, agent, text, view.task.id, { person, ...(option && { option }) });
    // It did not take it (its window, say): the question stays open.
    if (run.state === "failed") throw new Error(run.error ?? `${agent} did not take it`);
  };

  /** The question an answer names, with the others that wait: by its id, so an answer to one that is closed or has changed finds none. */
  const asked = (key: string, args: TaskCommandArgs<"task.answer">) => {
    const now = waitingNow(state(key));
    const item = now.find((w) => w.entry.id === args.id && w.entry.task === args.task);
    if (!item) {
      const runtime = state(key).board.byId.get(args.task)?.runtime;
      throw new Refusal("gone", "that question is not open any more: it was answered, or it changed", Boolean(runtime?.agent) && runtime!.computer === undefined);
    }
    const { from } = item;
    const close = async () => {
      // The chat may have written new problems meanwhile: then this one is not there to close.
      if (from.from === "issue") await manager.setIssueStates(key, args.task, [{ index: from.index, title: from.issue.title }], "resolved").catch(() => undefined);
    };
    // Named when the chat asks other things too (not by words of its own that would hand the task back).
    const title = from.from === "issue" ? from.issue.title : from.from === "reason" ? from.reason.replace(/^Needs you: /, "") : "";
    const others = now.some((w) => w !== item && w.entry.task === args.task && w.entry.text);
    return { ...item, close, title, name: others && title && !handsToManager(title) ? title : "" };
  };

  const answer = async (key: string, args: TaskCommandArgs<"task.answer">, strong: boolean): Promise<string> => {
    const { entry, from, close, name } = asked(key, args);
    const view = viewOf(key, args.task);
    const agent = chatOf(view);
    const { language } = manager.context(key).project.settings;

    if (args.choice !== undefined) {
      if (entry.strong && !strong) throw new Refusal("strong", "this gives the chat a right: answer it at the computer, or with a key that asks for the person (Face ID, fingerprint)");
      const picked = entry.choices?.[args.choice];
      if (!picked) throw new Refusal("invalid", "that question has no such option");
      if (picked.act === "approve") {
        await manager.addEvent(key, { type: "approved", task: args.task, agent: view.runtime.agent }, "ui");
        return `${args.task} is approved`;
      }
      const option = from.from === "issue" ? from.issue.choices?.[args.choice] : undefined;
      if (from.from !== "issue" || !option) throw new Refusal("invalid", "that question has no such option");
      if (inWindow(from)) {
        // Read in the window by the app (else it has no options), and compared with the window again there.
        await runs.answerWindow(key, agent, args.choice, "person").catch((e) => {
          throw /no longer asks|asks nothing/.test((e as Error).message) ? new Refusal("gone", (e as Error).message) : e;
        });
        return `picked in the window of ${agent}`;
      }
      await deliver(key, view, choiceMessage(from.issue.title, option, language), personKey(strong), true);
      await close();
      return `sent to ${agent}`;
    }

    const text = args.text ?? "";
    if (!entry.text) throw new Refusal("refused", "this is not answered in words: answer it at the computer");
    mayWrite(key, agent, strong);
    // "How is it going?" is no answer, and "go on with the manager" leaves the question to it.
    const answers = !asksStatus(text) && !handsToManager(text);
    await deliver(key, view, answers && name ? wordsMessage(name, text, language) : text, personKey(strong));
    if (answers) await close();
    return `sent to ${agent}`;
  };

  const decide = async (key: string, args: TaskCommandArgs<"task.answer">): Promise<string> => {
    const { entry, from, close, title, name } = asked(key, args);
    // By what waits here now, not by what this computer told the other one before.
    const not = notForManager(state(key), args.task);
    if (not) throw new Refusal("refused", `the person answers this themselves: ${not}`);
    const view = viewOf(key, args.task);
    const agent = chatOf(view);
    const { language } = manager.context(key).project.settings;
    const option = args.choice !== undefined && from.from === "issue" ? from.issue.choices?.[args.choice] : undefined;
    if (args.choice === undefined ? !entry.text : !option || !entry.choices?.[args.choice]) throw new Refusal("invalid", "that question has no such answer");
    const text = plain(option ? choiceMessage(title, option, language) : name ? wordsMessage(name, args.text!, language) : args.text!);
    free(key, agent);
    // As the manager's words, not the person's: the task does not become theirs by it.
    const run = await runs.reply(key, agent, text, args.task).catch((e) => {
      throw coded(e, { 409: "busy" });
    });
    if (run.state === "failed") throw new Error(run.error ?? `${agent} did not take it`);
    await close();
    await manager.addEvent(key, { type: "note", task: args.task, message: `Manager: ${option ? `chose "${option.label}" for "${title}"` : `replied — ${args.text}`}`.slice(0, 2000) }, "manager").catch(() => undefined);
    return `sent to ${agent}`;
  };

  const chat = (key: string, task: string): string | undefined => {
    try {
      return chatOf(viewOf(key, task));
    } catch {
      return undefined;
    }
  };
  // One answer at a time to a chat, and about a task: the next one sees what the last one closed, also when both came at
  // once. Other chats do not wait for it: a window that it opens may take a minute.
  const lanes = new Lanes();
  const inTurn = <T>(key: string, at: { task?: string; chat?: string }, work: () => Promise<T>): Promise<T> => {
    const to = at.chat ?? chat(key, at.task ?? "");
    return lanes.enter([...(at.task !== undefined ? [`task ${key} ${at.task}`] : []), ...(to !== undefined ? [`chat ${key} ${to}`] : [])], work);
  };

  return {
    chat,
    reply: (key, task, text, strong) =>
      inTurn(key, { task }, async () => {
        const view = viewOf(key, task);
        const agent = chatOf(view);
        const words = plain(text);
        free(key, agent);
        mayWrite(key, agent, strong);
        await runs.reply(key, agent, words, task, { person: personKey(strong) });
        return `sent to ${agent}`;
      }),
    answer: (key, args, strong) => inTurn(key, { task: args.task }, () => answer(key, args, strong)),
    decide: (key, args) => inTurn(key, { task: args.task }, () => decide(key, args)),
    show: async (key, task) => {
      const view = viewOf(key, task);
      const agent = chatOf(view);
      if (runs.terminals.of(key, agent)?.task !== task) throw new Refusal("gone", `${task} has no open Terminal window`);
      await runs.showWindow(key, agent).catch((e) => {
        // The phone says why, and what to do at the computer.
        if (e instanceof ControlError) throw new Refusal(e.why === "asking" ? "macAsks" : "macRefused", e.message);
        throw coded(e, { 404: "gone" });
      });
      return `the window of ${agent} is in front`;
    },
    later: async (key, { task, at, note }, strong) => {
      const view = viewOf(key, task);
      if (at !== null && (view.status === "done" || view.status === "review")) throw new Refusal("gone", `${task} is finished`);
      await runs.holdUntil(key, task, at, strong ? "person" : "phone", note).catch((e) => {
        throw coded(e, { 400: "invalid", 404: "gone", 409: "busy" });
      });
      return at === null ? `${task} is not held back any more` : `${task} is held back until ${new Date(at).toISOString()}`;
    },
    stop: async (key, task) => {
      viewOf(key, task);
      const work = atWorkOn(state(key).runners, task);
      const id = work && ("run" in work ? work.run : runs.terminals.of(key, work.window)?.current);
      if (!id) throw new Refusal("gone", `no chat is at work on ${task}`);
      runs.stop(id);
      return `${task} was stopped`;
    },
    access: (key, { chat, access }) =>
      inTurn(key, { chat }, async () => {
        const { project, board } = manager.context(key);
        if (!project.agents.some((a) => a.id === chat)) throw new Refusal("gone", `there is no chat ${chat} here`);
        const { store } = runs;
        const { provider, access: before } = store.chat(key, chat);
        // Said, not saved: the person would take a chat for held back that this setting does not reach.
        if (runsElsewhere(board, chat, provider)) throw new Refusal("elsewhere", `${chat} runs on another computer: its access is set there`);
        if (provider === "manual") throw new Refusal("refused", `${chat} is not run by the app on this computer: its access is set where it runs`);
        if (provider === "custom") throw new Refusal("refused", `${chat} runs with a command of its own, which has no access levels`);
        if (before === access) return `${chat} has this access already: ${access}`;
        const most = (await limit?.()) ?? "full";
        if (!withinAccess(access, most)) throw new Refusal("refused", `this computer lets no other device allow a chat more than ${most}: that is changed at this computer only`);
        // As the person: what they locked is locked against the manager, not against them.
        await runs.saveChat(key, chat, { access });
        changed(key, [`${chat}: access ${before} → ${access} (from the phone, confirmed there)`]);
        const until = runs.terminals.of(key, chat) ? "; its open Terminal window keeps the one before until it closes" : runs.isBusy(key, chat) ? "; what it does now goes on with the one before" : "";
        return `${chat}: access ${before} → ${access}${until}`;
      }),
  };
}
