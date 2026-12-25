import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { api, copyText, type ManagerState, type PersonMessage } from "../api.ts";
import { MAX_IMAGES, prepareImage, readImage } from "../images.ts";
import { useI18n } from "../i18n.ts";
import { askedOfManager, localError, managerTalks, type Talk } from "../model.ts";
import { NotDone } from "./ManagerNotDone.tsx";
import { ManagerSays } from "./Markdown.tsx";
import { LONG_LOOK_MS, lookMinutes, runErrorText, sendAndAnswer } from "./ManagerLook.tsx";

interface Attached {
  /** Its id on this computer once it is saved there; until then it is on its way. */
  id?: string;
  local: string;
  url: string;
}

interface Draft {
  text: string;
  images: Attached[];
  /** The message being changed, instead of a new one. */
  editing?: string;
  /** What was being written before the person started to change a message. */
  before?: { text: string; images: Attached[] };
}

/** What is being written, kept per project: switching projects in the eye never sends it to another one. */
const drafts = new Map<string, Draft>();
const EMPTY: Draft = { text: "", images: [] };
let locals = 0;

/** An image of a message, read with the app's token (an <img> address cannot carry it). */
export function MessageImage({ projectKey, id }: { projectKey: string; id: string }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [large, setLarge] = useState(false);
  useEffect(() => {
    let on = true;
    readImage(projectKey, id).then(
      (u) => on && setUrl(u),
      () => on && setGone(true),
    );
    return () => {
      on = false;
    };
  }, [projectKey, id]);
  if (gone) return <span className="chat-image gone">{t("chat_imageGone")}</span>;
  if (!url) return <span className="chat-image" aria-hidden="true" />;
  return (
    <>
      <button className="chat-image" onClick={() => setLarge(true)} title={t("chat_imageOpen")} aria-label={t("chat_imageOpen")}>
        <img src={url} alt="" />
      </button>
      {large &&
        createPortal(
          <button
            className="chat-image-large"
            onClick={() => setLarge(false)}
            aria-label={t("close")}
            autoFocus
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              // Closes the picture, not the eye behind it.
              e.nativeEvent.stopImmediatePropagation();
              e.stopPropagation();
              setLarge(false);
            }}
          >
            <img src={url} alt="" />
          </button>,
          document.body,
        )}
    </>
  );
}

/**
 * Writing to the manager as in any chat: messages can be changed or taken back while it has not
 * answered them, stopped, sent again and copied, and images go with them.
 */
export function ManagerChat({ projectKey, state, now, line }: { projectKey: string; state: ManagerState; now: number; line: () => CSSProperties }) {
  const { t } = useI18n();
  const [draft, setDraftState] = useState<Draft>(() => drafts.get(projectKey) ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [over, setOver] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  // The text and images follow the project; what is on its way when it changes still lands in its own.
  const setDraft = (change: (d: Draft) => Draft) => {
    const next = change(drafts.get(projectKey) ?? EMPTY);
    drafts.set(projectKey, next);
    setDraftState(next);
  };
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight + 2, 160)}px`;
    };
    fit();
    // The eye's window opens narrow, where even the hint takes many lines: measured again at each new width.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [draft.text]);

  // What was just sent, and its answer, come into view (not when the eye opens: what it has to say comes first).
  const end = useRef<HTMLDivElement>(null);
  const last = state.log.find((r) => r.message);
  const tail = `${state.queued?.map((m) => m.id).join()}|${last?.id}|${last?.state}`;
  const seen = useRef(tail);
  useEffect(() => {
    if (seen.current === tail) return;
    seen.current = tail;
    end.current?.scrollIntoView({ block: "nearest" });
  }, [tail]);

  const fail = (e: unknown) => setError(localError((e as Error).message, t));
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const attach = async (files: Iterable<Blob>) => {
    setError(null);
    for (const file of files) {
      const room = MAX_IMAGES - (drafts.get(projectKey) ?? EMPTY).images.length;
      if (room <= 0) return setError(t("chat_imagesMax", { n: MAX_IMAGES }));
      const local = `local-${(locals += 1)}`;
      try {
        const { blob, url } = await prepareImage(file);
        setDraft((d) => ({ ...d, images: [...d.images, { local, url }] }));
        const { id } = await api.uploadManagerImage(projectKey, blob);
        setDraft((d) => ({ ...d, images: d.images.map((i) => (i.local === local ? { ...i, id } : i)) }));
      } catch (e) {
        setDraft((d) => ({ ...d, images: d.images.filter((i) => i.local !== local) }));
        fail(e);
      }
    }
  };

  const uploading = draft.images.some((i) => !i.id);
  const empty = !draft.text.trim() && !draft.images.length;
  const send = async (answerFirst = false) => {
    if (empty || uploading) return;
    const text = draft.text.trim();
    const images = draft.images.map((i) => i.id!);
    const ok = await act(() =>
      draft.editing
        ? api.editManagerMessage(projectKey, draft.editing, text, images)
        : // While a long look goes on, the person may have it stopped so their message is answered first.
          answerFirst
          ? sendAndAnswer(projectKey, text, images)
          : api.messageManager(projectKey, text, images),
    );
    if (ok) setDraft((d) => (d.before ? { ...d.before } : EMPTY));
  };
  const cancelEdit = () => setDraft((d) => (d.before ? { ...d.before } : EMPTY));

  const talks = managerTalks(state);
  const shown = all ? talks : talks.slice(-4);
  /** Whether a message can still be changed where it is (it waits, or is being read), or only sent anew. */
  const open = (talk: Talk) => talk.queued || (talk.run?.state === "running" && !state.live?.acting);

  /** Puts a message into the field: to change it, or to send it once more in other words. */
  const edit = async (talk: Talk, m: PersonMessage) => {
    const images: Attached[] = [];
    for (const id of m.images ?? []) {
      const url = await readImage(projectKey, id).catch(() => null);
      if (url) images.push({ id, local: id, url });
    }
    setError(null);
    setDraft((d) => ({
      text: m.text,
      images,
      ...(open(talk) && { editing: m.id }),
      ...((d.text.trim() || d.images.length) && !d.editing && { before: { text: d.text, images: d.images } }),
      ...(d.editing && d.before && { before: d.before }),
    }));
    field.current?.focus();
  };
  const answering = state.live && !state.live.acting && talks.some((x) => x.run?.state === "running");
  const longLook = state.live && !state.live.acting && now - Date.parse(state.live.startedAt) >= LONG_LOOK_MS;

  return (
    <div
      className={`holo-chat ${over ? "drop" : ""}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setOver(false);
        void attach(e.dataTransfer.files);
      }}
    >
      <h4 style={line()}>{t("eye_talk")}</h4>
      {talks.length > shown.length && (
        <button className="holo-older" onClick={() => setAll(true)}>
          {t("chat_older", { n: talks.length - shown.length })}
        </button>
      )}
      {shown.map((talk) => (
        <div key={talk.key} className={`holo-talk ${talk.queued ? "queued" : ""}`} style={line()}>
          {talk.messages.map((m) => (
            <div key={m.id} className={`holo-you ${draft.editing === m.id ? "editing" : ""}`}>
              {Boolean(m.images?.length) && (
                <div className="chat-images">
                  {m.images!.map((id) => (
                    <MessageImage key={id} projectKey={projectKey} id={id} />
                  ))}
                </div>
              )}
              {m.text && <p>{askedOfManager(m.text, t)}</p>}
              <div className="chat-tools">
                {m.edited && <span className="chat-edited">{t("chat_edited")}</span>}
                {talk.queued && <span className="chat-edited">{talk.last ? t("chat_failedWaits") : t("chat_waits")}</span>}
                {!m.brief && (
                  <button onClick={() => void edit(talk, m)} disabled={busy} title={t(talk.queued ? "chat_editWaits" : open(talk) ? "chat_editReading" : "chat_editAgain")}>
                    {t(talk.run?.state === "done" ? "chat_editSend" : "chat_edit")}
                  </button>
                )}
                {talk.queued && (
                  <button onClick={() => void act(() => api.unsendManagerMessage(projectKey, m.id))} disabled={busy}>
                    {t("chat_unsend")}
                  </button>
                )}
                {talk.queued && talk.last && !m.brief && (
                  <button onClick={() => void act(() => api.editManagerMessage(projectKey, m.id, m.text, m.images ?? []))} disabled={busy}>
                    {t("chat_retry")}
                  </button>
                )}
                {!talk.queued && !m.brief && (talk.run?.state === "failed" || talk.run?.state === "stopped") && (
                  <button onClick={() => void act(() => api.messageManager(projectKey, m.text, m.images ?? []))} disabled={busy}>
                    {t("chat_resend")}
                  </button>
                )}
                {m.text && !m.brief && <CopyButton text={m.text} />}
              </div>
            </div>
          ))}
          {(talk.run ?? talk.last) && <Answer talk={talk} />}
        </div>
      ))}
      <div ref={end} className="holo-chat-end" />
      <div className="holo-input" style={line()}>
        {draft.editing ? (
          <div className="holo-look-note">
            <span>{t(state.queued?.some((m) => m.id === draft.editing) ? "chat_editingWaits" : "chat_editingReading")}</span>
            <button className="holo-go" onClick={cancelEdit}>
              {t("cancel")}
            </button>
          </div>
        ) : (
          longLook && (
            <div className="holo-look-note">
              <span>
                {t("look_busyNote", {
                  n: lookMinutes(state.live!, now),
                  tasks: state.live!.about.length ? state.live!.about.join(", ") : t("look_projectShort"),
                })}
              </span>
              <button className="holo-go" disabled={busy || empty || uploading} title={t("look_answerFirstHint")} onClick={() => void send(true)}>
                {t("look_answerFirst")}
              </button>
            </div>
          )
        )}
        {draft.images.length > 0 && (
          <div className="chat-images chat-attached">
            {draft.images.map((i) => (
              <span key={i.local} className={`chat-image ${i.id ? "" : "sending"}`}>
                <img src={i.url} alt="" />
                <button onClick={() => setDraft((d) => ({ ...d, images: d.images.filter((x) => x.local !== i.local) }))} aria-label={t("chat_imageRemove")} title={t("chat_imageRemove")}>
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        <button className="holo-attach" onClick={() => picker.current?.click()} disabled={busy} title={t("chat_attachHint")} aria-label={t("chat_attach")}>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="9" cy="10" r="1.8" />
            <path d="m4 18 5.5-5 3.5 3 3-2.5 4.5 4" />
          </svg>
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void attach(files);
          }}
        />
        <textarea
          ref={field}
          value={draft.text}
          rows={2}
          maxLength={4000}
          placeholder={t("eye_talkPlaceholder")}
          title={t("eye_sendHint")}
          aria-label={t("eye_talk")}
          onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
            if (!files.length) return;
            e.preventDefault();
            void attach(files);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              if (draft.editing) cancelEdit();
            }
            // As in other chats: up in an empty field brings the last message back to change it.
            if (e.key === "ArrowUp" && empty) {
              const talk = [...talks].reverse().find((x) => x.messages.some((m) => !m.brief));
              const m = talk && [...talk.messages].reverse().find((x) => !x.brief);
              if (!m) return;
              e.preventDefault();
              void edit(talk, m);
            }
          }}
        />
        {answering && empty ? (
          <button className="holo-go holo-stop" disabled={busy} title={t("look_stopHint")} onClick={() => void act(() => api.stopManagerLook(projectKey, "leave"))}>
            ■ {t("look_stop")}
          </button>
        ) : (
          <button className="holo-go" disabled={busy || empty || uploading} onClick={() => void send()}>
            {busy || uploading ? "…" : t(draft.editing ? "chat_save" : "eye_send")}
          </button>
        )}
      </div>
      {error && (
        <p className="holo-err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Answer({ talk }: { talk: Talk }) {
  const { t } = useI18n();
  const run = (talk.run ?? talk.last)!;
  const said = run.reply ?? run.summary;
  return (
    <>
      <div className="holo-answer">
        {run.state === "done" && said ? (
          <ManagerSays label={t("eye_managerSays")} text={said} />
        ) : (
          <p>
            <b>{t("eye_managerSays")}:</b>{" "}
            {run.state === "running" ? (
              <span className="holo-thinking">{t("eye_thinking")}</span>
            ) : run.state === "failed" ? (
              <span className="holo-err">{runErrorText(run, t)}</span>
            ) : run.state === "stopped" ? (
              <span className="holo-stopped">{runErrorText(run, t)}</span>
            ) : (
              "—"
            )}
          </p>
        )}
        {run.state === "done" && said && (
          <div className="chat-tools">
            <CopyButton text={said} />
          </div>
        )}
      </div>
      <NotDone run={run} className="holo-err" />
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() =>
        void copyText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        })
      }
    >
      {t(done ? "chat_copied" : "chat_copy")}
    </button>
  );
}
