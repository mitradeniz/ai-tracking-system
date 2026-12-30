import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { authoringPrompt, type AuthoringInput } from "@aitrack/core";
import { HttpError } from "../manager.ts";
import type { ManagerUser } from "./manager-user.ts";
import { agentPath, claudeHasOption, resolveBinary } from "./env.ts";
import { buildInvocation, OutputParser, PROVIDER_INFO, writeInvocationFiles, type ProviderId, type RunUsage } from "./providers.ts";

/**
 * Writes a project plan with an AI CLI installed on this computer (the "Create with AI" step of the
 * new-project wizard). The CLI runs read-only in the project's folder, so it can look at the code
 * but not change it, and answers with the project file as JSON.
 *
 * The manager and the other short jobs start here too. Where a project's chats have a macOS user of their own
 * (docs/chats-user.md), all of them run as the manager's user ("own"): they read what chats wrote and decide about it. None
 * runs as the person then, nor as the chats' user.
 */

export const GENERATOR_PROVIDERS = ["claude", "codex", "antigravity", "gemini", "copilot", "cursor", "deepseek"] as const;
export type GeneratorProvider = (typeof GENERATOR_PROVIDERS)[number];

export interface GenerateRequest {
  provider: GeneratorProvider;
  model?: string;
  effort?: string;
  /** Program path when the CLI is not on PATH (tests use a stand-in). */
  binary?: string;
  /** Folder the CLI runs in, usually the repository the project file goes into. */
  cwd: string;
  /** The manager's own macOS user, when the chats that work in this folder have one of theirs. */
  own?: ManagerUser;
  input: AuthoringInput;
}

export interface GenerateJob {
  id: string;
  provider: GeneratorProvider;
  state: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  endedAt?: string;
  /** Recent activity lines: files read, commands, messages. */
  activity: string[];
  tools: number;
  usage?: RunUsage;
  /** The CLI's final answer, which should contain the JSON document. */
  answer?: string;
  error?: string;
  /** When the CLI last wrote anything. */
  lastOutputAt?: string;
  /** A command it runs now with a time of its own, until when, and why. */
  long?: { command: string; ms: number; until: string; why?: string };
  /** Stopped because it wrote nothing for too long (see PromptRequest.quietMs). */
  stalled?: boolean;
}

interface Job extends GenerateJob {
  child: ChildProcess | null;
  stopRequested: boolean;
  /** Settles when the job has ended. */
  ended: Promise<void>;
  end: () => void;
}

/** Any prompt answered by a CLI running read-only in a folder (the manager, integrating proposals). */
export interface PromptRequest {
  provider: GeneratorProvider;
  model?: string;
  effort?: string;
  binary?: string;
  cwd: string;
  /** Run as this macOS user, which only reads. It is told where "cwd" is, or the first of "orIn" when it cannot open that. */
  own?: ManagerUser;
  orIn?: string[];
  prompt: string;
  /** Read-only commands it may run without asking (Claude Code rules, e.g. "Bash(git diff:*)"). */
  readTools?: string[];
  /** Commands it may not run, whatever else allows them (the same rules). */
  notTools?: string[];
  /** More folders it may read. */
  addDirs?: string[];
  /** Images that belong to the prompt (their paths are in it): for a CLI that takes them with the prompt (Codex). */
  images?: string[];
  /**
   * Stop it when it writes nothing for this long (a command that waits, a network that hangs). A
   * command given a time of its own is waited for until that time is up, and graceMs more.
   */
  quietMs?: number;
  graceMs?: number;
  /** More environment for the CLI (no secrets: with "own" it is among the arguments, which other users can read). */
  env?: Record<string, string>;
  /** Claude Code: stream its output as it is written (thinking included), when the CLI can. */
  partial?: boolean;
}

const MAX_MINUTES = 20;
const clip = (s: string, n = 300) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

export class ProjectGenerator {
  private jobs = new Map<string, Job>();
  private closed = false;

  async start(req: GenerateRequest): Promise<GenerateJob> {
    if (!GENERATOR_PROVIDERS.includes(req.provider)) throw new HttpError(400, `Unknown CLI "${String(req.provider)}".`);
    let cwd = path.resolve(req.cwd);
    let nowhere = false;
    if (!existsSync(cwd)) {
      // A folder that does not exist yet (it is created with the project file): nothing to read.
      if (req.input.canReadRepository) throw new HttpError(400, `Folder not found: ${cwd}`);
      cwd = tmpdir();
      nowhere = true;
    } else if (!statSync(cwd).isDirectory()) throw new HttpError(400, `Not a folder: ${cwd}`);
    if (!req.input.plan.trim() && !req.input.canReadRepository) throw new HttpError(400, "Describe the plan first.");
    const prompt = authoringPrompt(req.input);
    if (prompt.length > 400_000) throw new HttpError(400, "The plan is too long; shorten it or split it into milestones.");
    return this.launch({ ...req, cwd, prompt, nowhere });
  }

  /** Starts a CLI on a prompt, read-only in a folder; see start(). */
  async startPrompt(req: PromptRequest): Promise<GenerateJob> {
    if (!GENERATOR_PROVIDERS.includes(req.provider)) throw new HttpError(400, `Unknown CLI "${String(req.provider)}".`);
    const cwd = path.resolve(req.cwd);
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new HttpError(400, `Folder not found: ${cwd}`);
    return this.launch({ ...req, cwd });
  }

  /** The job once it has ended. */
  async wait(id: string): Promise<GenerateJob> {
    const job = this.jobs.get(id);
    if (!job) throw new HttpError(404, `Unknown job "${id}"`);
    await job.ended;
    return this.view(job);
  }

  /** "nowhere": there is no folder to read. */
  private async launch(req: PromptRequest & { nowhere?: boolean }): Promise<GenerateJob> {
    const { own } = req;
    const there = own && (await this.placeAs(own, req));
    const prompt = `${there?.about ?? ""}${req.prompt}`;
    const cwd = there?.cwd ?? req.cwd;
    const addDirs = there?.addDirs ?? req.addDirs?.filter((d) => existsSync(d)) ?? [];
    const through = own?.through ?? [];
    const invocation = buildInvocation({
      runner: {
        provider: req.provider,
        access: "readonly",
        session: "perTask",
        unattended: true,
        network: false,
        model: req.model?.trim() || undefined,
        effort: req.effort?.trim() || undefined,
        binary: req.binary,
        ...(req.provider === "claude" && req.readTools?.length && { allowedTools: req.readTools.join("\n") }),
      },
      prompt,
      cwd,
      newSessionId: randomUUID(),
      ...(addDirs.length && { addDirs }),
      ...(req.images?.length && { images: req.images }),
    });
    // Claude Code's plan mode answers with a plan instead of the file. In its default mode it may read
    // files, and anything that would change them is refused, because nobody is there to approve it.
    if (invocation.format === "claude") {
      const i = invocation.args.indexOf("--permission-mode");
      if (i >= 0) invocation.args[i + 1] = "default";
      invocation.args.push("--disallowedTools", "Write", "Edit", "NotebookEdit");
      // Skills, commands and agents in the chats' folders would be taken from every folder it may read.
      // And "git log --output" writes a file: its own settings must not come from what a chat had it write.
      const refused = [...new Set([...(own ? ["Bash(*--output*)"] : []), ...(req.notTools ?? [])])];
      invocation.args.push(...refused, ...(own ? ["--setting-sources", "user"] : []));
    }
    const envPath = await agentPath();
    const binary = there ? there.binary : await resolveBinary(req.provider, invocation.command, req.binary, envPath);
    if (!binary) {
      throw new HttpError(400, `${PROVIDER_INFO[req.provider].name} was not found. Install it and sign in once in a terminal, or choose "Use another AI".`);
    }
    // Written as it comes, a long thought is output too: silence then means it waits for something.
    if (req.partial && invocation.format === "claude" && (await claudeHasOption(binary, envPath, "--include-partial-messages", through))) {
      invocation.args.push("--include-partial-messages");
    }
    // Closed while it looked for the program: nobody would read what it writes, or stop it.
    if (this.closed) throw new HttpError(409, "The app is closing.");

    let end = () => undefined as void;
    const ended = new Promise<void>((resolve) => (end = resolve));
    const job: Job = {
      id: `g-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
      provider: req.provider,
      state: "running",
      startedAt: new Date().toISOString(),
      activity: [],
      tools: 0,
      lastOutputAt: new Date().toISOString(),
      child: null,
      stopRequested: false,
      ended,
      end,
    };
    this.jobs.set(job.id, job);
    this.trim();

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: [path.dirname(binary), envPath].join(path.delimiter),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
      ...req.env,
    };
    delete env.ELECTRON_RUN_AS_NODE;
    // as-chats takes these along, and they are a chat's: what the app has of them is not the manager's.
    if (own) for (const name of Object.keys(env)) if (name.startsWith("AITRACK_")) delete env[name];
    const more = own && req.env ? ["/usr/bin/env", ...Object.entries(req.env).map(([k, v]) => `${k}=${v}`)] : [];
    const parser = new OutputParser(invocation.format);
    const stderrTail: string[] = [];
    let child: ChildProcess;
    try {
      writeInvocationFiles(invocation);
      const [program, ...args] = [...through, ...more, binary, ...invocation.args];
      child = spawn(program!, args, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });
    } catch (e) {
      job.state = "failed";
      job.error = (e as Error).message;
      job.endedAt = new Date().toISOString();
      job.end();
      return this.view(job);
    }
    job.child = child;
    child.stdin?.on("error", () => undefined);
    if (invocation.stdin !== undefined) child.stdin?.end(invocation.stdin);
    else child.stdin?.end();

    const note = (line: string) => {
      job.activity.push(clip(line));
      if (job.activity.length > 40) job.activity.splice(0, job.activity.length - 40);
    };
    if (child.stdout) {
      createInterface({ input: child.stdout }).on("line", (line) => {
        const now = Date.now();
        job.lastOutputAt = new Date(now).toISOString();
        for (const ev of parser.feed(line)) {
          // A command with a time of its own runs until its result comes back (or the next call starts).
          if (ev.kind === "tool") job.long = ev.wait ? { ...ev.wait, until: new Date(now + ev.wait.ms).toISOString() } : undefined;
          if (ev.kind === "toolDone" || ev.kind === "result") job.long = undefined;
          if (ev.kind === "activity") note(ev.text);
          else if (ev.kind === "message" && !ev.partial) note(`» ${ev.text}`);
          else if (ev.kind === "error") note(`! ${ev.text}`);
        }
        job.tools = parser.tools;
        job.usage = { ...parser.usage };
      });
    }
    if (child.stderr) {
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (!line.trim()) return;
        stderrTail.push(line);
        if (stderrTail.length > 20) stderrTail.shift();
      });
    }
    const timer = setTimeout(() => {
      job.error = `Stopped after ${MAX_MINUTES} minutes.`;
      this.kill(job, "SIGTERM");
    }, MAX_MINUTES * 60_000);
    timer.unref?.();
    // Nothing written for too long: it waits for something that does not come. Stopped, with its last step.
    const quietMs = req.quietMs;
    const graceMs = req.graceMs ?? 60_000;
    const watchdog = quietMs
      ? setInterval(() => {
          if (job.state !== "running" || job.stalled || job.stopRequested) return;
          const last = Date.parse(job.lastOutputAt ?? job.startedAt);
          const deadline = Math.max(last + quietMs, job.long ? Date.parse(job.long.until) + graceMs : 0);
          if (Date.now() <= deadline) return;
          job.stalled = true;
          const step = job.activity[job.activity.length - 1];
          const minutes = Math.max(1, Math.round((Date.now() - last) / 60_000));
          job.error = `Stalled: it wrote nothing for ${minutes} minute(s)${step ? `; its last step: ${step}` : ""}.`;
          this.kill(job, "SIGTERM");
          const stuck = job.child;
          setTimeout(() => {
            if (job.child === stuck) this.kill(job, "SIGKILL");
          }, 5000).unref?.();
        }, Math.max(100, Math.min(15_000, Math.floor(quietMs / 4))))
      : null;
    watchdog?.unref?.();

    let settled = false;
    const settle = (code: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (watchdog) clearInterval(watchdog);
      job.long = undefined;
      queueMicrotask(() => job.end());
      job.child = null;
      job.endedAt = new Date().toISOString();
      job.tools = parser.tools;
      job.usage = { ...parser.usage };
      const answer = parser.finalMessage();
      const result = parser.result;
      if (job.stopRequested) {
        job.state = "stopped";
        return;
      }
      const ok = !error && !job.stalled && code === 0 && (result ? result.ok : true) && answer.length > 0;
      if (ok) {
        job.state = "done";
        job.answer = answer;
      } else {
        job.state = "failed";
        job.answer = answer || undefined;
        job.error = clip(
          error ??
            job.error ??
            (result && !result.ok ? result.error : undefined) ??
            parser.errors[parser.errors.length - 1] ??
            (stderrTail.slice(-3).join(" ").trim() || `${PROVIDER_INFO[job.provider].name} exited with code ${code}`),
          2000,
        );
      }
    };
    child.on("error", (e) => settle(null, (e as Error).message));
    child.on("close", (code) => settle(code));
    return this.view(job);
  }

  /**
   * Asked before each start, as what that user has may have changed. What is missing is said, and nothing starts as somebody else.
   * It starts in an empty folder and is told where to look: in a folder of the chats, their settings would be its own.
   */
  private async placeAs(own: ManagerUser, req: PromptRequest & { nowhere?: boolean }): Promise<{ cwd: string; addDirs: string[]; binary: string; about: string }> {
    const { name, bin } = PROVIDER_INFO[req.provider];
    if (req.provider === "deepseek") throw new HttpError(400, "DeepSeek Harness cannot run as the manager's own macOS user yet. Choose another CLI, or turn the setting off for this project.");
    const wanted = req.binary || bin!;
    const places = req.nowhere ? [] : [req.cwd, ...(req.orIn ?? [])];
    const more = req.addDirs ?? [];
    const look = await own.look([wanted], [...new Set([...places, ...more])]);
    const at = places.find((d) => look.folders[d]);
    if (!at && !req.nowhere) throw new HttpError(409, own.refuses(req.cwd, null)!);
    const binary = look.programs[wanted];
    if (!binary) throw new HttpError(400, `${name} was not found for the manager's own macOS user (${wanted}). Install it and sign in once as that user (docs/chats-user.md).`);
    const shut = more.filter((d) => !look.folders[d]);
    const about = [
      ...(at ? [`You are started in an empty folder. The folder this is about, also where it says "this folder" or "your working folder", is ${at}: read there by full paths.`] : []),
      ...(shut.length ? [`Not open to you, so do not count on having seen what is in them: ${shut.join(", ")}.`] : []),
    ];
    return {
      cwd: await own.desk(),
      addDirs: [...new Set([...(at ? [at] : []), ...more.filter((d) => look.folders[d])])],
      binary,
      about: about.length ? `${about.join("\n")}\n\n` : "",
    };
  }

  get(id: string): GenerateJob {
    const job = this.jobs.get(id);
    if (!job) throw new HttpError(404, `Unknown job "${id}"`);
    return this.view(job);
  }

  stop(id: string): GenerateJob {
    const job = this.jobs.get(id);
    if (!job) throw new HttpError(404, `Unknown job "${id}"`);
    if (job.state === "running" && job.child) {
      job.stopRequested = true;
      this.kill(job, "SIGTERM");
      const child = job.child;
      setTimeout(() => {
        if (job.child === child) this.kill(job, "SIGKILL");
      }, 5000).unref?.();
    }
    return this.view(job);
  }

  /** Stops every running job, and starts no more (the app is closing). */
  close(): void {
    this.closed = true;
    for (const job of this.jobs.values()) if (job.state === "running") this.stop(job.id);
  }

  private kill(job: Job, signal: NodeJS.Signals): void {
    const child = job.child;
    if (!child || child.pid === undefined) return;
    try {
      if (process.platform !== "win32") process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Already gone.
      }
    }
  }

  private trim(): void {
    const old = [...this.jobs.values()].filter((j) => j.state !== "running");
    for (const j of old.slice(0, Math.max(0, old.length - 10))) this.jobs.delete(j.id);
  }

  private view(job: Job): GenerateJob {
    const { child: _child, stopRequested: _stop, ended: _ended, end: _end, ...rest } = job;
    return { ...rest, activity: [...rest.activity], ...(rest.long && { long: { ...rest.long } }) };
  }
}
