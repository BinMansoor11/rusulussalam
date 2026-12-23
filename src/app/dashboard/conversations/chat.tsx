"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Conversation, Language } from "@/lib/conversations";
import { createClient } from "@/lib/supabase/browser";
import { EmptyState, Notice } from "@/app/ui/primitives";
import { chatCopy } from "./chat-copy";
import { ChatReport } from "./chat-report";
import { conversationCopy } from "./copy";
import { MESSAGE_LIMIT, parseMessage, type Participant } from "./messages";
import { useChat } from "./use-chat";

export function Chat({ id, initialStatus, role, publicId, locale, assigned, language }: {
  id: string;
  initialStatus: Conversation["status"];
  role: Participant;
  publicId: string;
  locale: Language;
  assigned: boolean;
  language: Conversation["language"];
}) {
  const chat = useChat(id, initialStatus);
  const copy = chatCopy[locale];
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<"invalid" | "failed" | "closed">();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const sendingRef = useRef(false);
  const olderInFlight = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const lastRead = useRef<string | undefined>(undefined);
  const restorePosition = useRef<{ height: number; top: number } | null>(null);
  const timeFormat = new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en", {
    dateStyle: "medium", timeStyle: "short",
  });
  const status = initialStatus === "ended" || initialStatus === "flagged" ? initialStatus : chat.status;
  const canSend = status === "active" && chat.online;
  const latest = chat.messages.at(-1)?.id;

  useEffect(() => {
    const node = log.current;
    if (!node) return;
    if (restorePosition.current) {
      const { height, top } = restorePosition.current;
      node.scrollTop = top + node.scrollHeight - height;
      restorePosition.current = null;
    } else if (followLatest.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [chat.messages]);

  // The log fills the remaining height, so stay at the newest message when that height changes.
  useEffect(() => {
    const node = log.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (followLatest.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [status]);

  useEffect(() => {
    const node = log.current;
    if (!latest || !node || status !== "active" || chat.loading || chat.accessLost) return;
    const controller = new AbortController();
    let sending = false;
    let retry: number | undefined;

    const markVisibleMessages = async () => {
      if (controller.signal.aborted || sending || lastRead.current === latest ||
        document.hidden || !navigator.onLine || node.scrollHeight - node.scrollTop - node.clientHeight > 8) return;
      sending = true;
      try {
        const { error } = await createClient().rpc("mark_conversation_read", {
          p_conversation_id: id, p_message_id: latest,
        }).abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]));
        if (!error && !controller.signal.aborted) lastRead.current = latest;
      } finally {
        sending = false;
        if (!controller.signal.aborted && lastRead.current !== latest && retry === undefined) {
          retry = window.setTimeout(() => {
            retry = undefined;
            mark();
          }, 5000);
        }
      }
    };

    const mark = () => { void markVisibleMessages().catch(() => {}); };
    const frame = window.requestAnimationFrame(mark);
    node.addEventListener("scroll", mark);
    window.addEventListener("online", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      controller.abort();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(retry);
      node.removeEventListener("scroll", mark);
      window.removeEventListener("online", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [id, latest, status, chat.loading, chat.accessLost]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || sendingRef.current) return;
    const content = draft;
    if (!content.trim() || Array.from(content).length > MESSAGE_LIMIT) {
      setSendError("invalid");
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(undefined);
    try {
      const { data, error } = await createClient().rpc("send_message", {
        p_conversation_id: id, p_content: content,
      }).retry(false).abortSignal(AbortSignal.timeout(15000));
      if (error?.code === "P0001" && error.message === "Conversation is closed to messages") {
        setSendError("closed");
        return;
      }
      const message = error ? null : parseMessage(data);
      if (!message) throw new Error("Message persistence unconfirmed");
      followLatest.current = true;
      chat.merge([message]);
      setDraft("");
    } catch {
      setSendError("failed");
    } finally {
      sendingRef.current = false;
      setSending(false);
      chat.refresh();
    }
  }

  async function loadOlder() {
    if (!chat.online || olderInFlight.current) return;
    olderInFlight.current = true;
    setLoadingOlder(true);
    setOlderError(false);
    const node = log.current;
    if (node) restorePosition.current = { height: node.scrollHeight, top: node.scrollTop };
    try {
      await chat.loadOlder();
    } catch {
      restorePosition.current = null;
      setOlderError(true);
    } finally {
      olderInFlight.current = false;
      setLoadingOlder(false);
    }
  }

  if (chat.accessLost) return <p className="panel" role="alert">{copy.unavailable}</p>;

  return (
    <section className={`panel flex flex-col overflow-hidden !p-0 ${status === "waiting" ? "" : "h-[calc(100dvh-10rem)] min-h-[26rem] max-lg:order-first"}`}
      aria-labelledby="messages-heading">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="brand-mark !rounded-full" />
          <div className="min-w-0">
            <h2 id="messages-heading" className="display-heading text-xl text-foreground">{copy.messages}</h2>
          </div>
        </div>
        <button type="button" className="button-secondary" onClick={chat.refresh} disabled={!chat.online}>
          {conversationCopy[locale].refresh}
        </button>
      </header>
      <p className="border-b border-line bg-tint px-4 py-1.5 text-xs text-muted sm:px-5">{copy.peerSupport}</p>
      <div className="flex min-h-0 flex-1 flex-col gap-3 bg-background p-3 sm:px-5">
        {!chat.online ? <Notice>{copy.offline}</Notice> :
          chat.syncError ? <Notice error>{copy.syncFailed}</Notice> :
          !chat.connected && status !== "ended" && status !== "flagged" &&
            <Notice>{copy.reconnecting}</Notice>}
        {status !== "waiting" && (
          <>
            {chat.hasOlder && (
              <button type="button" onClick={loadOlder} disabled={loadingOlder || !chat.online}
                className="button-secondary mx-auto !flex">
                {loadingOlder ? copy.loadingOlder : copy.older}
              </button>
            )}
            {olderError && <Notice error>{copy.olderFailed}</Notice>}
            {chat.loading ? <Notice>{copy.loading}</Notice> :
              !chat.messages.length && !chat.syncError && <EmptyState>{copy.empty}</EmptyState>}
            <div ref={log} tabIndex={chat.messages.length ? 0 : undefined} role="log" aria-labelledby="messages-heading"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
              onScroll={event => {
                const node = event.currentTarget;
                followLatest.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
              }}>
              {/* Always left to right, so your own messages stay on the right in Urdu too. */}
              <ol dir="ltr" className="space-y-4 pr-1">
                {chat.messages.map(message => {
                  const mine = message.role === role && message.publicId === publicId;
                  return (
                    <li key={message.id} className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : ""}`}>
                      <span aria-hidden="true" className={`hidden size-8 shrink-0 place-items-center rounded-full font-display text-xs font-semibold sm:grid ${mine ? "bg-brand-light text-white" : "bg-line text-brand"}`}>
                        {message.publicId.slice(4, 6)}
                      </span>
                      <div className={`flex min-w-0 max-w-[85%] flex-col gap-1 sm:max-w-[72%] ${mine ? "items-end" : "items-start"}`}>
                        <div className={`max-w-full rounded-shell px-4 py-2.5 ${mine ? "rounded-ee-sm bg-brand text-white" : "rounded-es-sm border border-line bg-surface"}`}>
                          <p dir="auto" lang={language === "ur" ? "ur" : undefined} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.content}</p>
                        </div>
                        <p dir={locale === "ur" ? "rtl" : "ltr"} className="flex flex-wrap items-center gap-x-1 text-xs text-muted">
                          <bdi>{message.publicId}</bdi>
                          {" · "}<time dateTime={message.createdAt}>{timeFormat.format(new Date(message.createdAt))}</time>
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </>
        )}
      </div>
      <footer className="max-h-[65%] shrink-0 space-y-2 overflow-y-auto border-t border-line p-3 sm:px-5">
        {status === "active" ? (
          <form method="post" onSubmit={send} aria-busy={sending}>
            <label htmlFor="message" className="block text-sm font-semibold">{copy.message}</label>
            <div className="flex items-end gap-2">
              <textarea id="message" dir="auto" lang={language === "ur" ? "ur" : undefined} required rows={1}
                className="field flex-1 resize-none" value={draft} onChange={event => setDraft(event.target.value)}
                readOnly={sending} />
              <button type="submit" className="button min-h-12 sm:px-7" disabled={!canSend || sending}>
                {sending ? copy.sending : copy.send}
              </button>
            </div>
          </form>
        ) : status !== "waiting" && <Notice>{copy.closed}</Notice>}
        {sendError && <Notice error>
          {sendError === "invalid" ? copy.invalid : sendError === "closed" ? copy.closed : copy.sendFailed}
        </Notice>}
        {(assigned || status === "active") && <ChatReport id={id} locale={locale} online={chat.online} refresh={chat.refresh} />}
      </footer>
    </section>
  );
}
