import { describe, expect, it } from "vitest";
import { codexRecordedReset, nextClockTime, resetTime, usageLimit } from "../src/runners/limits.ts";

// 2026-11-14 10:00 UTC: 13:00 in Istanbul.
const NOW = Date.UTC(2026, 10, 14, 10, 0, 0);

describe("usage limits", () => {
  it("reads when each CLI's limit resets", () => {
    expect(resetTime("Claude AI usage limit reached|1794655200", NOW)).toBe(1794655200 * 1000);
    expect(resetTime("You've hit your usage limit. Upgrade to Pro or try again in 2 hours 13 minutes.", NOW)).toBe(NOW + (2 * 60 + 13) * 60_000);
    expect(resetTime('{"error":{"type":"usage_limit_reached","resets_in_seconds":5025}}', NOW)).toBe(NOW + 5_025_000);
    expect(resetTime("Quota exceeded for quota metric. Please retry in 34.5s.", NOW)).toBe(NOW + 34_500);
    expect(resetTime("5-hour limit reached ∙ resets 3pm (Europe/Istanbul)", NOW)).toBe(Date.UTC(2026, 10, 14, 12, 0, 0));
    // 11am Istanbul has passed today: tomorrow.
    expect(resetTime("You've hit your limit · resets 11am (Europe/Istanbul)", NOW)).toBe(Date.UTC(2026, 10, 15, 8, 0, 0));
    // 14 November 2026 is a Saturday: next Monday.
    expect(resetTime("Weekly limit reached · resets Mon 9:30am (UTC)", NOW)).toBe(Date.UTC(2026, 10, 16, 9, 30, 0));
    expect(resetTime("Rate limit reached, try again at 2026-11-14T10:20:00Z", NOW)).toBe(Date.UTC(2026, 10, 14, 10, 20, 0));
  });

  it("tells a plan's limit from other errors, and guesses when no time is given", () => {
    expect(usageLimit("Prompt is too long", NOW)).toBeNull();
    expect(usageLimit("context window exceeded: token limit reached", NOW)).toBeNull();
    expect(usageLimit("Credit balance is too low", NOW)).toBeNull();
    // Antigravity counts its use in AI credits.
    expect(usageLimit("You are out of AI credits for this period", NOW, { provider: "antigravity", windowStart: NOW - 3_600_000 })).toMatchObject({ basis: "window", known: false });
    expect(usageLimit("boom: not signed in", NOW)).toBeNull();
    expect(usageLimit("Claude AI usage limit reached|1794655200", NOW)).toMatchObject({ known: true, until: 1794655200 * 1000 + 60_000 });
  });

  it("without a time in the message, takes it from the plan, never from trying again and again", () => {
    // A rate limit passes in a minute or two; when it comes back right away it is the plan's limit.
    expect(usageLimit("429 Too Many Requests", NOW)).toMatchObject({ known: false, basis: "rate", until: NOW + 2 * 60_000 });
    expect(usageLimit("429 Too Many Requests", NOW, { again: true, windowStart: NOW - 3_600_000 })).toMatchObject({
      basis: "window",
      until: NOW + 4 * 3_600_000 + 60_000,
    });
    // The 5-hour window: 5 hours after its first run.
    expect(usageLimit("Claude usage limit reached.", NOW, { provider: "claude", windowStart: NOW - 2 * 3_600_000 })).toMatchObject({
      known: false,
      basis: "window",
      until: NOW + 3 * 3_600_000 + 60_000,
    });
    // Codex's own records say when.
    expect(usageLimit("You've hit your usage limit.", NOW, { provider: "codex", recorded: NOW + 1_800_000 })).toMatchObject({
      known: true,
      basis: "codex",
      until: NOW + 1_800_000 + 60_000,
    });
    // Gemini's daily quota: midnight Pacific (08:00 UTC the next day in November).
    expect(usageLimit("Quota exceeded: you have exhausted your daily quota", NOW, { provider: "gemini" })).toMatchObject({
      basis: "day",
      until: Date.UTC(2026, 10, 15, 8, 0, 0) + 60_000,
    });
    // Copilot's monthly premium requests: the 1st, 00:00 UTC.
    expect(usageLimit("You have reached your monthly limit of premium requests.", NOW, { provider: "copilot" })).toMatchObject({
      basis: "month",
      until: Date.UTC(2026, 11, 1) + 60_000,
    });
  });

  it("treats DeepSeek's refusals as rate limits: its API has no plan windows", () => {
    expect(usageLimit("RATE_LIMITED: Rate Limit Reached (429)", NOW, { provider: "deepseek", windowStart: NOW - 3_600_000 })).toMatchObject({
      known: false,
      basis: "rate",
      until: NOW + 2 * 60_000,
    });
    expect(usageLimit("Rate limit reached", NOW, { provider: "deepseek", again: true })).toMatchObject({ basis: "rate", until: NOW + 15 * 60_000 });
    // An empty balance is not something waiting fixes.
    expect(usageLimit("402 Insufficient Balance", NOW, { provider: "deepseek" })).toBeNull();
  });

  it("handles Cursor's billing cycle: the date when it is given, else a look a day later", () => {
    expect(resetTime("You've hit your usage limit. Your included usage resets on Dec 1.", NOW)).toBe(new Date(2026, 11, 1).getTime());
    expect(resetTime("Usage limit reached until 12/1/2026", NOW)).toBe(new Date(2026, 11, 1).getTime());
    expect(usageLimit("You've hit your usage limit for this billing cycle.", NOW, { provider: "cursor" })).toMatchObject({
      known: false,
      basis: "cycle",
      until: NOW + 24 * 3_600_000,
    });
  });

  it("reads the reset time from Codex's session records", () => {
    const lines = [
      JSON.stringify({ timestamp: "2026-11-14T09:00:00Z", type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: 40, window_minutes: 300, resets_in_seconds: 100 } } } }),
      JSON.stringify({
        timestamp: "2026-11-14T09:50:00Z",
        type: "event_msg",
        payload: { type: "token_count", rate_limits: { primary: { used_percent: 100, window_minutes: 300, resets_in_seconds: 3600 }, secondary: { used_percent: 61, resets_in_seconds: 400000 } } },
      }),
    ];
    expect(codexRecordedReset(lines, NOW)).toBe(Date.UTC(2026, 10, 14, 10, 50, 0));
    expect(codexRecordedReset([lines[0]!], NOW)).toBeNull();
    expect(codexRecordedReset([JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 100, resets_at: 1794655200 } } } })], NOW)).toBe(1794655200 * 1000);
  });

  it("finds the next time a clock shows an hour, in a time zone", () => {
    expect(nextClockTime(9, 0, null, "Asia/Tokyo", NOW)).toBe(Date.UTC(2026, 10, 15, 0, 0, 0));
    expect(nextClockTime(9, 0, null, "Not/AZone", NOW)).toBeGreaterThan(NOW);
  });

  describe("around the reset itself", () => {
    // 31 December 2026, 17:40 in Istanbul: the limit is over.
    const RESET = Date.UTC(2026, 11, 31, 14, 40, 0);
    const DAY = 24 * 3_600_000;
    const notice = "Usage limit reached · limit resets 5:40pm (Europe/Istanbul)";
    const wait = (text: string, at: number, ctx = {}) => usageLimit(text, at, { provider: "claude", ...ctx })!;

    it("does not take the time that just came for tomorrow's", () => {
      // Seconds before it, at it, and in the minute after: the same time to go on as when it was hit.
      for (const s of [-448, -30, -10, -1, 0, 1, 59]) expect(wait(notice, RESET + s * 1000), `${s} s`).toEqual({ until: RESET + 60_000, known: true, basis: "message", message: notice });
      // Some minutes later: over. A CLI that still refuses is asked again soon.
      for (const m of [1, 2, 5, 9]) expect(wait(notice, RESET + m * 60_000), `${m} min`).toMatchObject({ until: RESET + (m + 2) * 60_000, over: true });
      // With a weekday, a date or a whole time in the message it is the same.
      for (const text of ["Weekly limit reached · resets Thu 5:40pm (Europe/Istanbul)", `Claude AI usage limit reached|${RESET / 1000}`, "Usage limit reached, resets at 2026-12-31T14:40:00Z"]) {
        expect(wait(text, RESET + 1000).until, text).toBe(RESET + 60_000);
        expect(wait(text, RESET + 3 * 60_000), text).toMatchObject({ until: RESET + 5 * 60_000, over: true });
      }
      const newYear = new Date(2027, 0, 1).getTime();
      expect(wait("Usage limit reached, resets on Jan 1", newYear + 1000).until).toBe(newYear + 60_000);
      expect(usageLimit("You've hit your usage limit.", RESET + 1000, { provider: "codex", recorded: RESET })).toMatchObject({ until: RESET + 60_000, basis: "codex" });
      // Also when midnight is between the two.
      expect(wait("Usage limit reached · limit resets 11:58pm (UTC)", Date.UTC(2027, 0, 1, 0, 1))).toMatchObject({ until: Date.UTC(2027, 0, 1, 0, 3), over: true });
    });

    it("knows the notice of a limit that is over, long after, by the reset that was waited for", () => {
      for (const h of [0.5, 3, 18]) {
        const now = RESET + h * 3_600_000;
        expect(wait(notice, now, { past: RESET }), `${h} h`).toMatchObject({ over: true });
        // Nobody waited for it here: the next time the clock shows it.
        expect(wait(notice, now), `${h} h`).toEqual({ until: RESET + DAY + 60_000, known: true, basis: "message", message: notice });
      }
      expect(wait("Weekly limit reached · resets Thu 5:40pm (Europe/Istanbul)", RESET + 3_600_000, { past: RESET })).toMatchObject({ over: true });
    });

    it("still reads a new limit, a weekly one, and a time that is tomorrow", () => {
      const evening = RESET + 5 * 3_600_000;
      for (const past of [undefined, RESET]) {
        expect(wait("You've hit your 5-hour limit · resets 3:30am (Europe/Istanbul)", evening, { past })).toMatchObject({ until: Date.UTC(2027, 0, 1, 0, 31) });
        expect(wait("Usage limit reached · limit resets 10:40pm (Europe/Istanbul)", RESET + 60 * 60_000, { past })).toMatchObject({ until: RESET + 5 * 3_600_000 + 60_000 });
        expect(wait("Weekly limit reached · resets Mon 9:30am (UTC)", evening, { past })).toMatchObject({ until: Date.UTC(2027, 0, 4, 9, 31) });
        for (const w of [wait("Weekly limit reached · resets Mon 9:30am (UTC)", evening, { past }), wait(notice, RESET - 3_600_000, { past })]) expect(w.over).toBeUndefined();
      }
      // The next day at the same time: a limit of its own.
      expect(wait(notice, RESET + 20 * 3_600_000, { past: RESET })).toEqual({ until: RESET + DAY + 60_000, known: true, basis: "message", message: notice });
      // Midnight of a daily quota is the next one, also just after midnight.
      expect(usageLimit("Quota exceeded: you have exhausted your daily quota", Date.UTC(2026, 10, 15, 8, 1), { provider: "gemini" })).toMatchObject({ until: Date.UTC(2026, 10, 16, 8, 1) });
    });
  });
});
