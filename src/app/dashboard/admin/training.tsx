import Link from "next/link";
import type { Language, UserClient } from "@/lib/conversations";
import { MAX_TRAINING_SCORE, type TrainingDashboard } from "@/lib/training";
import { Avatar, EmptyState, Notice, StatusPill } from "@/app/ui/primitives";
import { languageNames } from "../conversations/copy";
import { SubmitButton } from "../submit-button";
import { trainingCopy } from "../training/copy";
import { assignTraining } from "./actions";
import { SelectAll } from "./select-all";

const text = {
  en: {
    assign: "Assign practice", help: "Each Da’ee gets a separate private practice chat with random questions. The free AI limit allows about 30 full chats a day.",
    choose: "Choose Da’ee", all: "Select all", language: "Practice language", assigning: "Assigning…", soon: "coming soon",
    open: "Unfinished practice", none: "No approved Da’ee yet.", results: "Practice results", noResults: "No practice assigned yet.",
    view: "View chat", self: (count: number) => `${count} marked by the volunteer`,
    saved: (assigned: number, skipped: number) => `Practice assigned: ${assigned}.${skipped ? ` Skipped: ${skipped} (unfinished practice or not approved).` : ""}`,
    invalid: "Choose at least one Da’ee.", failed: "The practice could not be assigned. Try again.", loadFailed: "Could not load practice chats. Refresh the page to try again.",
  },
  ur: {
    assign: "مشق تفویض کریں", help: "ہر داعی کو الگ نجی مشقی گفتگو اور مختلف سوالات ملتے ہیں۔ اے آئی کی مفت حد میں روزانہ تقریباً 30 مکمل گفتگو ہو سکتی ہیں۔",
    choose: "داعی منتخب کریں", all: "سب منتخب کریں", language: "مشق کی زبان", assigning: "تفویض ہو رہی ہے…", soon: "جلد دستیاب",
    open: "نامکمل مشق", none: "ابھی کوئی منظور شدہ داعی نہیں ہے۔", results: "مشق کے نتائج", noResults: "ابھی کوئی مشق تفویض نہیں ہوئی۔",
    view: "گفتگو دیکھیں", self: (count: number) => `${count} پر داعی نے خود نشان لگایا`,
    saved: (assigned: number, skipped: number) => `تفویض شدہ مشقیں: ${assigned}۔${skipped ? ` چھوڑے گئے: ${skipped} (نامکمل مشق یا غیر منظور شدہ)۔` : ""}`,
    invalid: "کم از کم ایک داعی منتخب کریں۔", failed: "مشق تفویض نہیں ہو سکی۔ دوبارہ کوشش کریں۔", loadFailed: "مشقی گفتگو لوڈ نہیں ہو سکی۔ صفحہ تازہ کر کے دوبارہ کوشش کریں۔",
  },
};

export async function TrainingAdmin({ client, language, notice, assigned, skipped }: {
  client: UserClient; language: Language; notice?: string | string[]; assigned: number; skipped: number;
}) {
  const { data, error } = await client.rpc("admin_training_dashboard");
  const copy = text[language];
  const shared = trainingCopy[language];
  if (error) return <Notice error>{copy.loadFailed}</Notice>;
  const { volunteers, sessions } = data as TrainingDashboard;
  const names = new Map(volunteers.map(volunteer => [volunteer.id, volunteer.full_name]));
  const dateFormat = new Intl.DateTimeFormat(language === "ur" ? "ur-PK" : "en-GB", { dateStyle: "medium", timeZone: "UTC" });

  return <>
    {notice === "training-saved" && <Notice>{copy.saved(assigned, skipped)}</Notice>}
    {notice === "training-invalid" && <Notice error>{copy.invalid}</Notice>}
    {notice === "training-failed" && <Notice error>{copy.failed}</Notice>}
    <section className="panel">
      <h2 className="display-heading text-lg text-foreground">{copy.assign}</h2>
      <p className="mt-1 text-sm text-muted">{copy.help}</p>
      {volunteers.length === 0 ? <EmptyState>{copy.none}</EmptyState> : <form action={assignTraining} className="mt-4 space-y-4">
        <fieldset>
          <legend className="text-sm font-semibold">{copy.choose}</legend>
          <div className="mt-2 grid max-h-96 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
            {volunteers.map(volunteer => <label key={volunteer.id}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-line bg-background p-3 text-sm has-disabled:cursor-default has-disabled:text-muted">
              <input type="checkbox" name="volunteerId" value={volunteer.id} disabled={volunteer.has_open_training}
                className="size-5 shrink-0 accent-brand" />
              <span className="min-w-0 break-words">{volunteer.full_name ?? volunteer.public_id}
                {volunteer.has_open_training && <span className="block text-xs">{copy.open}</span>}</span>
            </label>)}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-end gap-3">
          <SelectAll label={copy.all} />
          <label className="text-sm font-medium">{copy.language}
            <select name="language" defaultValue="en" className="field">
              <option value="en" lang="en">{languageNames.en}</option>
              {/* Enable after supabase/functions/training-bot/questions/ur.md is approved. */}
              <option value="ur" disabled>{languageNames.ur} ({copy.soon})</option>
            </select>
          </label>
          <SubmitButton label={copy.assign} pendingLabel={copy.assigning} className="button" />
        </div>
      </form>}
    </section>
    <section className="panel">
      <h2 className="display-heading text-lg text-foreground">{copy.results}</h2>
      {sessions.length === 0 ? <EmptyState>{copy.noResults}</EmptyState> : <ul className="inset-list mt-4">
        {sessions.map(session => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar publicId={session.volunteer_public_id} />
            <div className="min-w-0">
              <p className="break-words font-semibold">{names.get(session.volunteer_id) ?? session.volunteer_public_id}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-muted">
                {session.result ? <StatusPill tone={session.result === "shahadah" ? "positive" : "attention"}>{shared.results[session.result]}</StatusPill>
                  : <StatusPill>{shared.status[session.status]}</StatusPill>}
                {session.status !== "assigned" && <span>{shared.score}: <bdi>{session.score} / {MAX_TRAINING_SCORE}</bdi></span>}
                <span>{shared.answers(session.answers)}</span>
                {session.self_marked > 0 && <span>{copy.self(session.self_marked)}</span>}
                <time dateTime={session.created_at}>{dateFormat.format(new Date(session.created_at))}</time>
              </p>
            </div>
          </div>
          <Link href={`/dashboard/training/${session.id}`} className="button-secondary">{copy.view}</Link>
        </li>)}
      </ul>}
    </section>
  </>;
}
