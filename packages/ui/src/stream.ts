import { controlToken, forgetToken } from "./api.ts";

/** How long to wait before connecting again: after a break, and after the tracker refused the key. */
const AGAIN_MS = 3_000;
const REFUSED_MS = 15_000;

export interface StreamOptions {
  /** The connection broke or could not be made; it is tried again by itself. */
  onDown?: () => void;
  fetcher?: typeof fetch;
  token?: () => Promise<string | null>;
  againMs?: number;
  refusedMs?: number;
}

/**
 * The tracker's live events. Read with fetch, as an EventSource cannot send the app's key in a header
 * and an address with the key in it ends up in histories and logs. Like an EventSource it connects
 * again by itself. Returns what ends it.
 */
export function openStream(onEvent: (name: string, data: string) => void, options: StreamOptions = {}): () => void {
  const { onDown, fetcher = fetch, token = controlToken, againMs = AGAIN_MS, refusedMs = REFUSED_MS } = options;
  const end = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = async (): Promise<void> => {
    let wait = againMs;
    try {
      const key = await token();
      if (end.signal.aborted) return;
      const res = await fetcher("/api/stream", { headers: { accept: "text/event-stream", ...(key && { "x-aitrack-token": key }) }, cache: "no-store", signal: end.signal });
      if (res.ok && res.body) await read(res.body, onEvent, end.signal);
      else {
        if (res.status === 401) {
          wait = refusedMs;
          forgetToken();
        }
        await res.body?.cancel();
      }
    } catch {
      // Broken off, or nobody there: tried again below.
    }
    if (end.signal.aborted) return;
    onDown?.();
    timer = setTimeout(() => void connect(), wait);
  };
  void connect();

  return () => {
    end.abort();
    clearTimeout(timer);
  };
}

/** Takes events apart as they arrive: "event:" and "data:" lines, closed by an empty line. */
async function read(body: ReadableStream<Uint8Array>, onEvent: (name: string, data: string) => void, signal: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let name = "message";
  let data: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done || signal.aborted) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (line === "") {
        if (data.length) onEvent(name, data.join("\n"));
        name = "message";
        data = [];
        if (signal.aborted) return;
      } else if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
}
