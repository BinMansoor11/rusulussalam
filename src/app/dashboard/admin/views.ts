export const adminViews = ["overview", "applications", "assignments", "users", "training", "reports"] as const;
export type AdminView = typeof adminViews[number];

export function isAdminView(value: unknown): value is AdminView {
  return adminViews.some(view => view === value);
}
