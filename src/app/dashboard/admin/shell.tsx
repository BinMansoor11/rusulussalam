import Link from "next/link";
import type { ReactNode } from "react";
import { logout } from "@/app/auth/actions";
import { Icon, type IconName } from "@/app/ui/primitives";
import type { Language, UserClient } from "@/lib/conversations";
import { SubmitButton } from "../submit-button";
import { setAdminLanguage } from "./actions";
import type { AssignmentData } from "./assignments";
import { AutoRefresh, NewBadge } from "./new-badge";
import { adminCopy } from "./copy";
import { adminViews, type AdminView } from "./views";

const PENDING_LIMIT = 100;

const navCopy = {
  en: { menu: "Admin sections", overview: "Overview", applications: "Applications", assignments: "Assignments", users: "Users", training: "Practice", reports: "Reports", history: "History" },
  ur: { menu: "منتظم کے حصے", overview: "خلاصہ", applications: "درخواستیں", assignments: "تقرریاں", users: "صارفین", training: "مشق", reports: "رپورٹس", history: "ریکارڈ" },
};

const icons: Record<AdminView | "history", IconName> = {
  overview: "check", applications: "user", assignments: "chat", users: "users", training: "book", reports: "alert", history: "clock",
};

export async function getAdminNavData(client: UserClient) {
  const [assignments, reports, history] = await Promise.all([
    client.rpc("admin_assignment_dashboard"),
    client.rpc("admin_list_reports", { p_status: "pending", p_limit: PENDING_LIMIT }),
    client.rpc("admin_conversation_history", { p_offset: 0 }),
  ]);
  const idsOf = (rows: unknown) => Array.isArray(rows) ? rows.map(row => String(row.id)) : [];
  return {
    data: assignments.error ? null : assignments.data as AssignmentData,
    reportIds: idsOf(reports.data),
    historyIds: idsOf(history.data?.conversations),
  };
}

export function viewTitle(language: Language, view: AdminView) {
  return view === "overview" ? adminCopy[language].title : navCopy[language][view];
}

export function AdminShell({ language, current, publicId, nav, children }: {
  language: Language;
  current: AdminView | "history";
  publicId: string;
  nav: Awaited<ReturnType<typeof getAdminNavData>>;
  children: ReactNode;
}) {
  const copy = adminCopy[language];
  const labels = navCopy[language];
  // What each section holds now; the badge counts the ones not opened yet.
  const items: Partial<Record<AdminView | "history", string[]>> = {
    ...(nav.data && {
      applications: nav.data.users.filter(user => user.application_status === "pending").map(user => user.id),
      assignments: nav.data.conversations.filter(chat => chat.status === "waiting").map(chat => chat.id),
      users: nav.data.users.map(user => user.id),
    }),
    reports: nav.reportIds,
    history: nav.historyIds,
  };
  return (
    <main lang={language} dir={language === "ur" ? "rtl" : "ltr"}
      className="mx-auto grid w-full max-w-[82rem] items-start gap-4 px-4 py-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="panel min-w-0 !p-2 lg:sticky lg:top-16 lg:flex lg:h-[calc(100dvh-5rem)] lg:flex-col lg:overflow-y-auto">
        <AutoRefresh />
        <nav aria-label={labels.menu}>
          <ul className="flex gap-1 overflow-x-auto lg:flex-col">
            {([...adminViews, "history"] as const).map(view => (
              <li key={view} className="shrink-0">
                <Link href={view === "history" ? "/dashboard/admin/history" : `/dashboard/admin?view=${view}`}
                  aria-current={view === current ? "page" : undefined}
                  className="flex min-h-11 items-center gap-3 rounded-control px-3 text-base font-semibold hover:bg-tint aria-[current=page]:bg-brand aria-[current=page]:text-white">
                  <Icon name={icons[view]} className="size-5" />
                  {labels[view]}
                  {items[view] && <NewBadge storageKey={`hc-seen:${publicId}:${view}`} ids={items[view]}
                    // The overview already lists the waiting requests.
                    seeing={view === current || (current === "overview" && view === "assignments")} />}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-line p-1 pt-2 lg:mt-auto lg:flex-col lg:items-stretch">
          <p className="w-full text-xs text-muted">{copy.publicId} <bdi className="ms-1 break-all font-mono text-foreground lg:ms-0 lg:block">{publicId}</bdi></p>
          <form action={setAdminLanguage} className="flex items-end gap-2">
            <label className="min-w-0 flex-1 text-sm font-medium">
              <span className="sr-only lg:not-sr-only">{copy.locale}</span>
              <select key={language} name="interfaceLanguage" defaultValue={language} className="field">
                <option value="en" lang="en">English</option>
                <option value="ur" lang="ur">اردو</option>
              </select>
            </label>
            <SubmitButton label={copy.apply} pendingLabel={copy.saving} className="button-secondary" />
          </form>
          <form action={logout} className="lg:grid">
            <SubmitButton label={copy.signOut} pendingLabel={copy.signingOut} className="button-secondary" />
          </form>
        </div>
      </aside>
      <div className="min-w-0 space-y-4">{children}</div>
    </main>
  );
}

