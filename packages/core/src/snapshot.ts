import { answeredInWords } from "./asked.ts";
import { heldElsewhere, type Board, type BoardStatus, type Proposal, type Reason } from "./board.ts";
import type { TaskIssue } from "./schema.ts";

/** JSON-friendly view of a board, sent to the UI. Task definitions come from the project itself. */
export interface TaskSnapshot {
  id: string;
  status: BoardStatus;
  agent: string | null;
  /** The other computer whose chat has it, or had it last (its device id), and whether one there has it now. Left out: this computer. */
  computer?: string;
  elsewhere?: true;
  summary: string | null;
  reason: string | null;
  pr: string | null;
  verify: string | null;
  issues: TaskIssue[];
  /** Problems (by their place in issues) whose chat got an answer in words after it wrote them down. Left out: none. */
  answered?: number[];
  lastMessage: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  depsDone: boolean;
  dispatchable: boolean;
  candidates: string[];
  reasons: Reason[];
  /** The tasks the chat waited for, when they are done and the task goes back to it. */
  resumes: string[] | null;
  layer: number;
  chain: number;
  critical: boolean;
  dependents: string[];
}

export interface AgentSnapshot {
  id: string;
  holding: string[];
  hasRoom: boolean;
  dispatchable: string[];
  /** The other computer this chat works on, or worked on last (its device id). */
  computer?: string;
  /** The tasks it holds on other computers, by computer, while the computers work together. */
  there?: Record<string, string[]>;
}

export interface BoardSnapshot {
  tasks: TaskSnapshot[];
  agents: AgentSnapshot[];
  counts: Board["counts"];
  order: string[];
  cycle: string[] | null;
  layers: number;
  proposals: Proposal[];
}

export function serializeBoard(board: Board): BoardSnapshot {
  const tasks = board.tasks.map((v) => {
    const answered = answeredInWords(v.runtime.history, v.runtime.issues);
    return {
      id: v.task.id,
      status: v.status,
      agent: v.runtime.agent ?? null,
      ...(v.runtime.computer !== undefined && { computer: v.runtime.computer }),
      ...(heldElsewhere(v.runtime) && { elsewhere: true as const }),
      summary: v.runtime.summary ?? null,
      reason: v.runtime.reason ?? null,
      pr: v.runtime.pr ?? null,
      verify: v.runtime.verify ?? null,
      issues: v.runtime.issues,
      ...(answered && { answered }),
      lastMessage: v.runtime.lastMessage ?? null,
      updatedAt: v.runtime.updatedAt ?? null,
      startedAt: v.runtime.startedAt ?? null,
      finishedAt: v.runtime.finishedAt ?? null,
      depsDone: v.depsDone,
      dispatchable: v.dispatchable,
      candidates: v.candidates,
      reasons: v.reasons,
      resumes: v.resumes ?? null,
      layer: v.layer,
      chain: v.chain,
      critical: v.critical,
      dependents: board.graph.dependents.get(v.task.id) ?? [],
    };
  });
  return {
    tasks,
    agents: board.agents.map((a) => ({
      id: a.agent.id,
      holding: a.holding,
      hasRoom: a.hasRoom,
      dispatchable: a.dispatchable,
      ...(a.computer !== undefined && { computer: a.computer }),
      ...(a.there && { there: a.there }),
    })),
    counts: board.counts,
    order: board.graph.order,
    cycle: board.graph.cycle,
    layers: tasks.reduce((max, t) => Math.max(max, t.layer + 1), 0),
    proposals: board.proposals,
  };
}
