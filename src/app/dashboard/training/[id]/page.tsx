import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getDashboardProfile } from "@/lib/auth";
import { isConversationId } from "@/lib/conversations";
import { preferredLanguage } from "@/lib/language-preference";
import { createClient } from "@/lib/supabase/server";
import { getTrainingGuides, MAX_TRAINING_SCORE, type TrainingSession } from "@/lib/training";
import { getSiteLanguage } from "@/app/ui/locale";
import { Notice, PageHeading, StatusPill } from "@/app/ui/primitives";
import { trainingCopy } from "../copy";
import { TrainingChat } from "../training-chat";

export const metadata: Metadata = { title: "Practice chat" };

export default async function TrainingPage({ params }: PageProps<"/dashboard/training/[id]">) {
  const client = await createClient();
  const profile = await getDashboardProfile(client);
  if (profile?.role !== "volunteer" && profile?.role !== "admin") redirect("/dashboard");
  const { id } = await params;
  if (!isConversationId(id)) notFound();
  const { data, error } = await client.rpc("get_training_session", { p_session_id: id });
  if (!error && data === null) notFound();
  const session = error ? null : data as TrainingSession;
  const locale = await getSiteLanguage(await preferredLanguage(profile.public_id, await getSiteLanguage()));
  const copy = trainingCopy[locale];
  const own = profile.role === "volunteer";
  const showGuides = own && session &&
    (session.status === "completed" || session.messages.some(message => message.needs_self_mark));
  const guides = showGuides ? await getTrainingGuides(client, id) : [];

  return (
    <main lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} className="workspace !space-y-3 !py-4">
      <Link href={own ? "/dashboard" : "/dashboard/admin?view=training"} className="button-secondary gap-2">
        <span aria-hidden="true" className="rtl:rotate-180">←</span>{copy.back}
      </Link>
      <PageHeading title={copy.title} description={session && <span className="flex flex-wrap items-center gap-3">
        <bdi className="font-mono text-sm font-semibold text-foreground">{session.volunteer_public_id}</bdi>
        <StatusPill tone={session.status === "active" ? "attention" : undefined}>{copy.status[session.status]}</StatusPill>
        {session.result && <StatusPill tone={session.result === "shahadah" ? "positive" : "attention"}>{copy.results[session.result]}</StatusPill>}
        <span>{copy.answers(session.answers)}</span>
        {session.score !== null && session.status !== "assigned" &&
          <span>{copy.score}: <bdi>{session.score} / {MAX_TRAINING_SCORE}</bdi></span>}
      </span>} />
      {guides === null && <Notice error>{copy.guideFailed}</Notice>}
      {session ? <TrainingChat session={session} guides={guides ?? []} locale={locale} readOnly={!own} /> :
        <Notice error>{copy.loadFailed}</Notice>}
    </main>
  );
}
