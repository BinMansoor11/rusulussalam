import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { logout } from "@/app/auth/actions";
import { getDashboardProfile } from "@/lib/auth";
import { getVisitorConversation, isOpen } from "@/lib/conversations";
import { conversationLanguages } from "@/lib/conversation-language";
import { preferredLanguage } from "@/lib/language-preference";
import { createClient } from "@/lib/supabase/server";
import { getSiteLanguage } from "../ui/locale";
import { Avatar, Card, FieldLabel, Icon, Notice, PageHeading, StatusPill } from "../ui/primitives";
import { saveLanguage, startConversation } from "./actions";
import { ConversationStatus } from "./conversations/conversation-status";
import { chatCopy } from "./conversations/chat-copy";
import { conversationCopy } from "./conversations/copy";
import { DashboardMessageRefresh } from "./conversations/dashboard-message-refresh";
import { getUnreadCounts } from "./conversations/unread";
import { StatusRefresh } from "./conversations/status-refresh";
import { SubmitButton } from "./submit-button";
import { VolunteerDashboard } from "./volunteer/dashboard";

export const metadata: Metadata = { title: "Dashboard" };
const dashboardCopy = {
  en: {
    title: "Welcome to Purpose of Life", urgent: "When you need urgent help", steps: ["Requested", "Matched", "Chatting"], intro: "When you’re ready, request a private conversation about Islam with a volunteer.",
    profile: "Your conversation identity", id: "Public ID", visitor: "Visitor", signout: "Sign out", signing: "Signing out…",
    failed: "We couldn’t load your profile. Refresh this page or try signing in again.",
    signoutFailed: "We couldn’t sign you out. Try again shortly.",
    privacy: "The person you talk with sees this ID. Your email is used to sign in.",
  },
  ur: {
    title: "مقصدِ زندگی میں خوش آمدید", urgent: "جب فوری مدد درکار ہو", steps: ["درخواست", "رضاکار مقرر", "گفتگو"], intro: "جب آپ تیار ہوں، اسلام کے بارے میں کسی رضاکار سے نجی گفتگو کی درخواست کریں۔",
    profile: "گفتگو میں آپ کی شناخت", id: "عوامی شناخت", visitor: "مہمان", signout: "سائن آؤٹ", signing: "سائن آؤٹ ہو رہا ہے…",
    failed: "آپ کا پروفائل نہیں کھل سکا۔ صفحہ تازہ کریں یا دوبارہ سائن اِن کریں۔",
    signoutFailed: "سائن آؤٹ نہیں ہو سکا۔ کچھ دیر بعد دوبارہ کوشش کریں۔",
    privacy: "دوسرا شخص یہ شناخت دیکھتا ہے۔ آپ کی ای میل سائن اِن کے لیے استعمال ہوتی ہے۔",
  },
};

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const client = await createClient();
  const profile = await getDashboardProfile(client);
  const { notice } = await searchParams;
  if (profile?.role === "admin") {
    redirect(notice === "signout-failed" ? "/dashboard/admin?notice=signout-failed" : "/dashboard/admin");
  }
  const language = await preferredLanguage(profile?.public_id, await getSiteLanguage());
  const locale = await getSiteLanguage(language);
  if (profile?.role === "volunteer") {
    return <VolunteerDashboard client={client} publicId={profile.public_id} language={locale} notice={notice} />;
  }
  const copy = conversationCopy[locale];
  const ui = dashboardCopy[locale];
  const [visitorState, unread] = profile?.role === "visitor"
    ? await Promise.all([getVisitorConversation(client), getUnreadCounts(client)]) : [null, null];
  // Completed steps of Requested → Matched → Chatting.
  const current = visitorState?.conversation?.status;
  const progress = current === "active" ? 3 : current === "waiting" ? 1 : 0;
  const activeId = visitorState?.conversation?.status === "active" ? visitorState.conversation.id : "";

  return (
    <main lang={locale} dir={locale === "ur" ? "rtl" : "ltr"} className="workspace">
      <DashboardMessageRefresh topics={activeId} />
      <PageHeading title={ui.title} description={ui.intro} actions={
        <form action={logout}>
          <SubmitButton label={ui.signout} pendingLabel={ui.signing} className="button-secondary" />
        </form>
      } />
      {notice === "signout-failed" && <Notice error>{ui.signoutFailed}</Notice>}
      {!profile ? (
        <Notice error>{ui.failed}</Notice>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)_17rem]">
          <Card className="overflow-hidden !p-0 text-center">
            <div aria-hidden="true" className="h-14 bg-brand" />
            <div className="px-4 pb-4">
              <Avatar publicId={profile.public_id} className="mx-auto -mt-8 size-16 border-4 border-surface text-lg" />
              <h2 className="mt-2 text-base font-semibold">{ui.profile}</h2>
              <dl className="mt-2">
                <dt className="text-xs text-muted">{ui.id}</dt>
                <dd className="break-all font-mono text-sm font-semibold" dir="ltr">{profile.public_id}</dd>
              </dl>
              <div className="mt-3 flex justify-center"><StatusPill>{ui.visitor}</StatusPill></div>
            </div>
          </Card>
          <div className="min-w-0 space-y-4">
            {visitorState && !visitorState.failed && (
              <Card>
                <ol className="grid grid-cols-3">
                  {ui.steps.map((step, index) => (
                    <li key={step} aria-current={index === Math.min(progress, 2) && progress > 0 ? "step" : undefined} className="relative text-center">
                      {index > 0 && <span aria-hidden="true" className={`absolute start-0 top-4 h-0.5 w-full -translate-x-1/2 rtl:translate-x-1/2 ${index < progress ? "bg-brand" : "bg-line"}`} />}
                      <span className={`relative mx-auto grid size-8 place-items-center rounded-full text-sm font-semibold ${index < progress ? "bg-brand text-white" : "bg-line text-muted"}`}>
                        {index < progress ? <Icon name="check" className="size-4" /> : index + 1}
                      </span>
                      <span className="mt-1.5 block text-sm">{step}</span>
                    </li>
                  ))}
                </ol>
              </Card>
            )}
            {visitorState ? (
              <>
                {visitorState.conversation && <ConversationStatus conversation={visitorState.conversation}
                  interfaceLanguage={locale} unread={unread?.get(visitorState.conversation.id)} />}
                {visitorState.failed ? (
                  <Card>
                    <Notice error>{copy.loadFailed}</Notice>
                    <StatusRefresh label={copy.refresh} pendingLabel={copy.refreshing} />
                  </Card>
                ) : (!visitorState.conversation || !isOpen(visitorState.conversation)) && (
                  <Card>
                    <h2 className="display-heading text-lg text-foreground sm:text-2xl">{copy.request}</h2>
                    {profile.conversation_language && <p className="mt-2 text-sm text-muted">
                      {copy.language} · {conversationLanguages[profile.conversation_language]}
                    </p>}
                    <form action={profile.conversation_language ? startConversation : saveLanguage} className="mt-5 flex flex-wrap items-end gap-3">
                      {!profile.conversation_language && <>
                      <div className="min-w-0 flex-[1_1_13rem]">
                      <FieldLabel id="language" label={copy.language}>
                        <select id="language" name="language" defaultValue={language} className="field">
                          {Object.entries(conversationLanguages).map(([code, label]) => <option key={code} value={code} lang={code}>{label}</option>)}
                        </select>
                      </FieldLabel>
                      </div>
                      </>}
                      {profile.conversation_language
                        ? <SubmitButton label={copy.request} pendingLabel={copy.requesting} className="button" />
                        : <SubmitButton label={copy.saveLanguage} pendingLabel={copy.saving} className="button" />}
                    </form>
                    {notice === "language-saved" && <Notice className="mt-3">{copy.saved}</Notice>}
                    {notice === "invalid-language" && <Notice className="mt-3" error>{copy.invalidLanguage}</Notice>}
                    {notice === "request-failed" && <Notice className="mt-3" error>{copy.requestFailed}</Notice>}
                    {notice === "end-failed" && <Notice className="mt-3" error>{copy.endFailed}</Notice>}
                  </Card>
                )}
              </>
            ) : null}
          </div>
          <div className="space-y-4">
            <Card>
              <span className="mb-2 grid size-9 place-items-center rounded-card bg-tint text-brand"><Icon name="lock" /></span>
              <p className="text-sm leading-relaxed text-muted">{ui.privacy}</p>
            </Card>
            <Card>
              <span className="mb-2 grid size-9 place-items-center rounded-card bg-[#f8efd9] text-[#70531c]"><Icon name="alert" /></span>
              <h2 className="text-base font-semibold">{ui.urgent}</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">{chatCopy[locale].peerSupport}</p>
            </Card>
          </div>
        </div>
      )}
    </main>
  );
}
