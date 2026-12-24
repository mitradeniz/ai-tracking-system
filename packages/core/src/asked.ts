/**
 * When a chat asked what it asks, and whether it was answered in words since: worked out from everything
 * that happened to the task. The board's snapshot carries the result (snapshot.ts), so the desktop app and
 * the phone go by the same.
 */

import { answersOne } from "./answers.ts";
import { asksStatus } from "./person.ts";
import type { TaskIssue, TrackEvent } from "./schema.ts";

/** How the event of a message to a chat begins; the second when it came from a phone without the person's fingerprint. */
export const REPLY_SENT = "Reply sent: ";
export const PHONE_REPLY = "Reply sent from a phone without the fingerprint: ";
/** What was written to the chat, when this is the message of such an event. */
export const replyWords = (message: string | null | undefined): string | undefined => [REPLY_SENT, PHONE_REPLY].flatMap((b) => (message?.startsWith(b) ? [message.slice(b.length)] : []))[0];

/** What a problem asks, without what the person did with it. */
export const askKey = (i: TaskIssue) => JSON.stringify([i.title, i.detail ?? "", i.kind ?? "", i.permission ?? null, (i.choices ?? []).map((c) => [c.label, c.reply ?? "", c.recommended ?? false])]);

/**
 * The person's (or the manager's) words went to the chat: what it asked before that is answered. "How is
 * it going?" answers nothing, and an answer that names its question closes that one only (it is marked).
 */
const isReply = (e: TrackEvent) => {
  const said = e.type === "started" && e.source === "runner" ? replyWords(e.message) : undefined;
  return said !== undefined && !asksStatus(said) && !answersOne(said);
};

/**
 * When each open problem was asked, and since when the task waits as it does. A question that is
 * reported twice was asked once; one that comes back after the chat went on is asked anew.
 */
export function askedAt(history: readonly TrackEvent[]) {
  let issues = new Map<string, { at: string; said: number }>();
  let status = { key: "", at: "" };
  let went = false;
  let reply = -1;
  history.forEach((e, i) => {
    if (e.type === "dispatched" || e.type === "started" || e.type === "reopened" || e.type === "approved") went = true;
    if (isReply(e)) reply = i;
    const states = e.type === "blocked" || e.type === "failed" || e.type === "review" || e.type === "done";
    if (e.issues) {
      const next = new Map<string, { at: string; said: number }>();
      for (const issue of e.issues) {
        if (issue.state) continue;
        const key = askKey(issue);
        const was = issues.get(key);
        // A note only marks problems resolved or open: nothing is asked again.
        if (was && e.type === "note") next.set(key, was);
        else next.set(key, { at: was && was.said > reply && !(went && states) ? was.at : e.ts, said: i });
      }
      issues = next;
    } else if (e.type === "dispatched" || e.type === "done" || e.type === "approved" || e.type === "reopened") issues.clear();
    if (states) {
      const key = JSON.stringify([e.type === "done" ? "review" : e.type, e.reason ?? "", e.message ?? ""]);
      if (key !== status.key || went) status = { key, at: e.ts };
      went = false;
    }
  });
  return {
    issue: (issue: TaskIssue) => issues.get(askKey(issue))?.at,
    /** Asked before the last reply to the chat. */
    answered: (issue: TaskIssue) => (issues.get(askKey(issue))?.said ?? history.length) < reply,
    status: status.at,
  };
}

export type Asked = ReturnType<typeof askedAt>;

/**
 * The open problems of a task that its chat got an answer in words for, by their place in the list. Null
 * when there are none. Which of them that closes is the rule's to say (needs.ts): a permission stays.
 */
export function answeredInWords(history: readonly TrackEvent[], issues: readonly TaskIssue[]): number[] | null {
  if (!issues.some((i) => !i.state)) return null;
  const asked = askedAt(history);
  const out = issues.flatMap((issue, index) => (!issue.state && asked.answered(issue) ? [index] : []));
  return out.length ? out : null;
}
