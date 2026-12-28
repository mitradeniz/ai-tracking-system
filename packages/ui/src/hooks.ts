import { useCallback, useEffect, useRef, useState } from "react";
import { openStream } from "./stream.ts";
import { api, ApiError, type Activity, type ProjectDetail, type ProjectSummary, type RunLogEvent, type RunnerState } from "./api.ts";

/** Live run output, for components that show a run's log. */
export const RUNLOG_EVENT = "aitrack:runlog";
/** A chat did or asked something in the app, or the connection is there again and it may have. */
export const CHAT_ACTIONS_EVENT = "aitrack:chatactions";

/**
 * Projects and the selected project's detail, kept live through server-sent events with a slow
 * poll as a safety net. Shared by the main window and the floating window.
 */
export function useTracker(selected: string | null, onActivity?: (a: Activity) => void, onError?: (message: string) => void) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [cloud, setCloud] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // The tracker does not take this page's key, or the page has none.
  const [locked, setLocked] = useState(false);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [live, setLive] = useState(false);
  const [runners, setRunners] = useState<RunnerState | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const activityRef = useRef(onActivity);
  activityRef.current = onActivity;
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const loadProjects = useCallback(async () => {
    try {
      const r = await api.projects();
      setProjects(r.projects);
      setCloud(r.cloud === true);
      setLoaded(true);
      setLocked(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setLocked(true);
        return;
      }
      errorRef.current?.((e as Error).message);
    }
  }, []);

  const loadDetail = useCallback(async (key: string | null) => {
    if (!key) {
      setDetail(null);
      return;
    }
    try {
      const d = await api.project(key);
      if (selectedRef.current === key) setDetail(d);
    } catch (e) {
      // Only a project that is gone clears the screen. A failed request (the tracker busy for a
      // moment, a connection dropped while the Mac woke up) keeps what is shown; the next change
      // or poll fills it in. Clearing it made the whole page fall back to the welcome screen and
      // come back.
      if (selectedRef.current === key && e instanceof ApiError && e.status === 404) setDetail(null);
    }
  }, []);

  const loadRunners = useCallback(async (key: string | null) => {
    if (!key) {
      setRunners(null);
      return;
    }
    try {
      const r = await api.runners(key);
      if (selectedRef.current === key) setRunners(r);
    } catch (e) {
      if (selectedRef.current === key && e instanceof ApiError && e.status === 404) setRunners(null);
    }
  }, []);

  const refresh = useCallback(() => {
    void loadProjects();
    void loadDetail(selectedRef.current);
    void loadRunners(selectedRef.current);
  }, [loadProjects, loadDetail, loadRunners]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    void loadDetail(selected);
    void loadRunners(selected);
  }, [selected, loadDetail, loadRunners]);

  useEffect(() => {
    let timer: number | undefined;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 120);
    };
    let runnersTimer: number | undefined;
    const runnersSoon = () => {
      window.clearTimeout(runnersTimer);
      runnersTimer = window.setTimeout(() => void loadRunners(selectedRef.current), 120);
    };
    const onRunLog = (text: string) => {
      try {
        const data = JSON.parse(text) as RunLogEvent;
        window.dispatchEvent(new CustomEvent<RunLogEvent>(RUNLOG_EVENT, { detail: data }));
        if (data.lastActivity && data.key === selectedRef.current) {
          setRunners((r) =>
            r ? { ...r, runs: r.runs.map((x) => (x.id === data.runId ? { ...x, lastActivity: data.lastActivity } : x)) } : r,
          );
        }
      } catch {
        // Ignore malformed output.
      }
    };
    const close = openStream(
      (name, data) => {
        if (name === "hello" || name === "chatactions") window.dispatchEvent(new Event(CHAT_ACTIONS_EVENT));
        if (name === "hello") setLive(true);
        else if (name === "changed") soon();
        else if (name === "run" || name === "runners") runnersSoon();
        else if (name === "runlog") onRunLog(data);
        else if (name === "activity") {
          try {
            activityRef.current?.(JSON.parse(data) as Activity);
          } catch {
            // Ignore malformed activity.
          }
        }
      },
      { onDown: () => setLive(false) },
    );
    const poll = window.setInterval(refresh, 15000);
    return () => {
      close();
      window.clearInterval(poll);
      window.clearTimeout(timer);
      window.clearTimeout(runnersTimer);
    };
  }, [refresh, loadRunners]);

  return { projects, cloud, loaded, locked, detail, live, refresh, runners };
}
