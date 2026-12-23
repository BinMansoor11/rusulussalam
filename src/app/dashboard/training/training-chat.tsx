"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FunctionsHttpError } from "@supabase/supabase-js";
import type { Language } from "@/lib/conversations";
import { createClient } from "@/lib/supabase/browser";
import { trainingMarks, type TrainingGuide, type TrainingSession } from "@/lib/training";
import { Notice, StatusPill } from "@/app/ui/primitives";
import { markTones, trainingCopy } from "./copy";

type Problem = "invalid" | "notReady" | "failed";
const MESSAGE_LIMIT = 2000;

export function TrainingChat({ session, guides, locale, readOnly }: {
  session: TrainingSession;
  guides: TrainingGuide[];
  locale: Language;
  readOnly: boolean;
}) {
  const copy = trainingCopy[locale];
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem>();
  const [refreshing, startRefresh] = useTransition();
  const running = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const busy = sending !== null || refreshing;
  const { messages, status } = session;
  const last = messages.at(-1);
  const unmarked = status === "active" && last?.sender === "volunteer";
  const selfMark = unmarked && last.needs_self_mark;
  // The saved copy replaces the temporary one after the refresh.
  const temporary = sending && !unmarked ? sending : null;

  useEffect(() => {
    const node = log.current;
    if (node && status === "active") node.scrollTop = node.scrollHeight;
  }, [messages.length, temporary, status]);

  async function run(body: { action: string; content?: string; mark?: string }) {
    if (running.current) return;
    running.current = true;
    setSending(body.content ?? "");
    setProblem(undefined);
    try {
      // Longer than the bot's own retries, so a slow AI reply is not cut off.
      const { error } = await createClient().functions.invoke("training-bot", {
        body: { ...body, sessionId: session.id }, timeout: 100_000,
      });
      if (!error) {
        // Also after "retry": the answer in the box was already saved.
        setDraft("");
      } else {
        const code = error instanceof FunctionsHttpError
          ? await error.context.json().then((value: { error?: string }) => value.error, () => undefined) : undefined;
        // After a conflict the refresh shows what another tab already did.
        if (code !== "conflict") setProblem(code === "not_ready" ? "notReady" : code === "invalid_request" ? "invalid" : "failed");
      }
    } catch {
      setProblem("failed");
    } finally {
      running.current = false;
      startRefresh(() => {
        router.refresh();
        setSending(null);
      });
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!draft.trim() || Array.from(draft).length > MESSAGE_LIMIT) setProblem("invalid");
    else void run({ action: "answer", content: draft });
  }

  function guideFor(index: number) {
    const ask = messages.slice(0, index).findLast(message => message.question_id !== null);
    return guides.find(guide => guide.questionId === ask?.question_id && guide.followUp === ask.follow_up);
  }

  return (
    <section className="panel flex flex-col overflow-hidden !p-0" aria-label={copy.title}>
      {!readOnly && <p className="border-b border-line bg-tint px-4 py-2 text-sm text-muted sm:px-5">
        {status === "completed" ? copy.finished : copy.intro}
      </p>}
      {messages.length > 0 && <div ref={log} tabIndex={0} role="log" aria-label={copy.title}
        className={`bg-background p-3 sm:px-5 ${status === "active" ? "max-h-[max(18rem,calc(100dvh-26rem))] overflow-y-auto overscroll-contain" : ""}`}>
        <ol dir="ltr" className="space-y-4">
          {messages.map((message, index) => {
            const guide = status === "completed" && message.sender === "volunteer" ? guideFor(index) : undefined;
            return <Bubble key={message.id} mine={message.sender === "volunteer"} content={message.content}
              name={message.sender === "volunteer" ? copy.you : copy.bot} locale={locale} language={session.language}>
              {message.mark && <p dir={locale === "ur" ? "rtl" : "ltr"} className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <StatusPill tone={markTones[message.mark]}>{copy.marks[message.mark]}</StatusPill>
                {message.marked_by === "volunteer" && copy.selfMarked}
              </p>}
              {guide && <details dir={locale === "ur" ? "rtl" : "ltr"} className="w-full rounded-card border border-line bg-surface px-3 text-sm">
                <summary className="min-h-11 cursor-pointer py-3 font-semibold">{copy.approved}</summary>
                <Guide guide={guide} language={session.language} keyPoints={copy.keyPoints} />
              </details>}
            </Bubble>;
          })}
          {temporary && <Bubble mine content={temporary} name={copy.you} locale={locale} language={session.language} />}
        </ol>
        {sending && <p role="status" className="mt-4 text-sm text-muted">{copy.typing}</p>}
      </div>}
      {!readOnly && status !== "completed" && <footer className="space-y-3 border-t border-line p-3 sm:px-5">
        {status === "assigned" && <>
          <p>{copy.startHelp}</p>
          <button type="button" className="button" disabled={busy} onClick={() => run({ action: "start" })}>
            {busy ? copy.starting : copy.start}
          </button>
        </>}
        {selfMark && <>
          <p className="text-sm font-semibold">{copy.selfTitle}</p>
          {guides[0] && <div className="rounded-card border border-line bg-tint p-3 text-sm">
            <h2 className="font-semibold">{copy.approved}</h2>
            <Guide guide={guides[0]} language={session.language} keyPoints={copy.keyPoints} />
          </div>}
          <div className="flex flex-wrap gap-2">
            {trainingMarks.map(mark => <button key={mark} type="button" className="button-secondary"
              disabled={busy || !guides[0]} onClick={() => run({ action: "self-mark", mark })}>{copy.marks[mark]}</button>)}
          </div>
        </>}
        {unmarked && !selfMark && <>
          <p className="text-sm">{copy.retryHelp}</p>
          <button type="button" className="button" disabled={busy} onClick={() => run({ action: "retry" })}>
            {busy ? copy.retrying : copy.retry}
          </button>
        </>}
        {status === "active" && !unmarked && <form method="post" onSubmit={send} aria-busy={busy}>
          <label htmlFor="message" className="block text-sm font-semibold">{copy.message}</label>
          <div className="flex items-end gap-2">
            <textarea id="message" dir="auto" lang={session.language} required rows={3} className="field flex-1 resize-y"
              value={sending ? "" : draft} onChange={event => setDraft(event.target.value)} readOnly={busy} />
            <button type="submit" className="button min-h-12 sm:px-7" disabled={busy}>{copy.send}</button>
          </div>
        </form>}
        {problem && <Notice error>{copy[problem]}</Notice>}
      </footer>}
    </section>
  );
}

function Bubble({ mine = false, content, name, locale, language, children }: {
  mine?: boolean; content: string; name: string; locale: Language; language: Language; children?: React.ReactNode;
}) {
  return <li className={`flex ${mine ? "flex-row-reverse" : ""}`}>
    <div className={`flex min-w-0 max-w-[85%] flex-col gap-1 sm:max-w-[72%] ${mine ? "items-end" : "items-start"}`}>
      <div className={`max-w-full rounded-shell px-4 py-2.5 ${mine ? "rounded-ee-sm bg-brand text-white" : "rounded-es-sm border border-line bg-surface"}`}>
        <p dir="auto" lang={language} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{content}</p>
      </div>
      <p dir={locale === "ur" ? "rtl" : "ltr"} className="text-xs text-muted">{name}</p>
      {children}
    </div>
  </li>;
}

function Guide({ guide, language, keyPoints }: { guide: TrainingGuide; language: Language; keyPoints: string }) {
  return <div className="space-y-2 pb-3">
    <p dir="auto" lang={language} className="whitespace-pre-wrap">{guide.goodAnswer}</p>
    {guide.keyPoints.length > 0 && <>
      <h3 className="font-semibold">{keyPoints}</h3>
      <ul dir="auto" lang={language} className="list-disc space-y-1 ps-5">{guide.keyPoints.map(point => <li key={point}>{point}</li>)}</ul>
    </>}
  </div>;
}
