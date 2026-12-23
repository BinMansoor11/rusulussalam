import Link from "next/link";
import { logout } from "@/app/auth/actions";
import { getMyConversations, type Language, type UserClient } from "@/lib/conversations";
import { getMyTraining, MAX_TRAINING_SCORE, selfStartsLeft } from "@/lib/training";
import { parseVolunteerSettings } from "@/lib/volunteer";
import { Avatar, EmptyState, Notice, PageHeading, Stat, StatusPill } from "@/app/ui/primitives";
import { conversationCopy, languageNames } from "../conversations/copy";
import { DashboardMessageRefresh } from "../conversations/dashboard-message-refresh";
import { getUnreadCounts, unreadLabel } from "../conversations/unread";
import { StatusRefresh } from "../conversations/status-refresh";
import { SubmitButton } from "../submit-button";
import { trainingCopy } from "../training/copy";
import { practiseAgain, saveVolunteerSettings, setVolunteerLanguage } from "./actions";
import { volunteerCopy } from "./copy";

const languages = ["en", "ur"] as const;

export async function VolunteerDashboard({ client, publicId, language, notice }: {
  client: UserClient;
  publicId: string;
  language: Language;
  notice?: string | string[];
}) {
  const copy = volunteerCopy[language];
  const practice = trainingCopy[language];
  const capacityLabel = language === "ur" ? "فعال گفتگوؤں کی حد" : "Conversation capacity";
  const [settingsResult, conversations, unread, training] = await Promise.all([
    client.rpc("get_my_volunteer_settings"),
    getMyConversations(client),
    getUnreadCounts(client),
    getMyTraining(client),
  ]);
  const startsLeft = training && selfStartsLeft(training);
  const settings = settingsResult.error ? null : parseVolunteerSettings(settingsResult.data);
  const active = conversations?.filter(chat => chat.status === "active" && chat.volunteerPublicId === publicId);
  return (
    <main lang={language} dir={language === "ur" ? "rtl" : "ltr"}
      className="workspace">
      <DashboardMessageRefresh topics={active?.map(chat => chat.id).sort().join(",") ?? ""} />
      <PageHeading title={copy.title} description={<span className="flex flex-wrap items-center gap-3">
        <bdi className="font-mono text-sm font-semibold text-foreground">{publicId}</bdi>
        {settings && <StatusPill tone={settings.available ? "positive" : undefined}>{settings.available ? copy.available : copy.unavailable}</StatusPill>}
      </span>} actions={
        <form action={logout}>
          <SubmitButton label={copy.signOut} pendingLabel={copy.signingOut} className="button-secondary" />
        </form>
      } />
      {notice === "signout-failed" && <Notice error>{copy.signOutFailed}</Notice>}
      <div className="grid gap-4 sm:grid-cols-3">
        {active && <Stat icon="chat" label={copy.active} value={active.length} />}
        {active && settings?.capacity && <Stat icon="users" label={capacityLabel} value={`${active.length} / ${settings.capacity}`} />}
        {unread.size > 0 && <Stat icon="clock" label={language === "ur" ? "نئے پیغامات" : "Unread messages"} value={[...unread.values()].reduce((sum, count) => sum + count, 0)} />}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <section className="panel">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="display-heading text-lg text-foreground">{copy.active}</h2>
            {active && <span className="rounded-md bg-background px-2 text-sm" role="status">{active.length}</span>}
          </div>
          {!active ? <Notice className="mt-3" error>{copy.activeFailed}</Notice> :
            active.length === 0 ? <EmptyState>{copy.activeEmpty}</EmptyState> : (
              <ul className="inset-list mt-4 space-y-3">
                {active.map(chat => (
                  <li key={chat.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar publicId={chat.visitorPublicId} />
                      <div>
                      <bdi className="font-mono">{chat.visitorPublicId}</bdi>
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-muted">
                        <StatusPill tone="positive">{copy.activeLabel}</StatusPill>
                        <span lang={chat.language}>{languageNames[chat.language]}</span>
                        {unread.has(chat.id) && <span role="status">
                          <StatusPill tone="attention">{unreadLabel(unread.get(chat.id) ?? 0, language)}</StatusPill>
                        </span>}
                      </p>
                      </div>
                    </div>
                    <Link href={`/dashboard/conversations/${chat.id}`} className="button-secondary">{conversationCopy[language].view}</Link>
                  </li>
                ))}
              </ul>
            )}
        </section>
        <div className="space-y-4">
        <section className="panel">
          <h2 className="display-heading text-lg text-foreground">{practice.section}</h2>
          {!training ? <Notice className="mt-3" error>{practice.loadFailed}</Notice> :
            training.length === 0 ? <p className="mt-2 text-sm text-muted">{practice.none}</p> : (
              <ul className="inset-list mt-2">
                {training.slice(0, 5).map(session => (
                  <li key={session.id} className="space-y-2 py-3 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={session.status === "completed" ? undefined : "attention"}>{practice.status[session.status]}</StatusPill>
                      {session.score !== null && <span>{practice.score}: <bdi>{session.score} / {MAX_TRAINING_SCORE}</bdi></span>}
                    </p>
                    {session.result && <p className="text-muted">{practice.results[session.result]}</p>}
                    <Link href={`/dashboard/training/${session.id}`} className={session.status === "completed" ? "button-secondary" : "button"}>
                      {session.status === "assigned" ? practice.start : session.status === "active" ? practice.continue : practice.open}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          {startsLeft === 0 ? <Notice className="mt-3">{practice.limit}</Notice> : startsLeft && (
            <form action={practiseAgain} className="mt-3 space-y-3 border-t border-line pt-3">
              <label className="block text-sm font-medium">{practice.language}
                <select name="language" className="field" defaultValue={training?.[0].language}>
                  {languages.map(option => <option key={option} value={option} lang={option}>{languageNames[option]}</option>)}
                </select>
              </label>
              <SubmitButton label={practice.again} pendingLabel={practice.starting} className="button" />
              <p className="text-sm text-muted">{practice.left(startsLeft)}</p>
            </form>
          )}
          {notice === "practice-limit" && startsLeft !== 0 && <Notice className="mt-3" error>{practice.limit}</Notice>}
          {notice === "practice-failed" && <Notice className="mt-3" error>{practice.againFailed}</Notice>}
        </section>
        <section className="panel">
          <h2 className="display-heading text-lg text-foreground">{copy.settings}</h2>
          {!settings ? <Notice className="mt-3" error>{copy.settingsFailed}</Notice> : (
            <form action={saveVolunteerSettings} key={JSON.stringify(settings)} className="mt-3 space-y-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-line bg-tint p-3 text-sm font-semibold">
                <input type="checkbox" role="switch" name="availability" defaultChecked={settings.available} className="size-5 shrink-0 accent-brand" />
                {copy.toggle}
              </label>
              <fieldset>
                <legend className="text-sm font-medium">{copy.languages}</legend>
                <div className="grid grid-cols-2 gap-x-2">
                {Object.entries(languageNames).map(([option, label]) => (
                  <label key={option} className="mt-2 flex min-h-10 cursor-pointer items-center gap-3 rounded-control border border-line bg-background px-3 text-sm">
                    <input type="checkbox" name="supportedLanguages" value={option}
                      defaultChecked={settings.languages.some(language => language === option)} className="size-5 accent-brand" />
                    <span lang={option}>{label}</span>
                  </label>
                ))}
                </div>
              </fieldset>
              <SubmitButton label={copy.save} pendingLabel={copy.saving} className="button" />
            </form>
          )}
          {notice === "volunteer-saved" && <Notice className="mt-3">{copy.saved}</Notice>}
          {notice === "volunteer-invalid-settings" && <Notice className="mt-3" error>{copy.invalidSettings}</Notice>}
          {notice === "volunteer-save-failed" && <Notice className="mt-3" error>{copy.saveFailed}</Notice>}
        </section>
        <section className="panel">
          <form action={setVolunteerLanguage} className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium" htmlFor="interface-language">
              {copy.interfaceLanguage}
              <select key={language} id="interface-language" name="interfaceLanguage" className="field" defaultValue={language}>
                {languages.map(option => <option key={option} value={option} lang={option}>{languageNames[option]}</option>)}
              </select>
            </label>
            <SubmitButton label={copy.changeLanguage} pendingLabel={copy.changingLanguage} className="button-secondary" />
          </form>
        </section>
        </div>
      </div>
      <StatusRefresh intervalMs={active?.length ? undefined : 20000} label={conversationCopy[language].refresh} pendingLabel={conversationCopy[language].refreshing} />
    </main>
  );
}
