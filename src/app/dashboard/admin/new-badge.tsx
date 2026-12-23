"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

const CHANGED = "hc-seen-changed";

function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  window.addEventListener(CHANGED, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(CHANGED, update);
  };
}

// ponytail: "seen" is stored per browser; move it to the database if admins need it across devices.
export function NewBadge({ storageKey, ids, seeing }: { storageKey: string; ids: string[]; seeing: boolean }) {
  const stored = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey) ?? "", () => null);
  const list = ids.join(",");

  useEffect(() => {
    if (!seeing) return;
    localStorage.setItem(storageKey, list);
    window.dispatchEvent(new Event(CHANGED));
  }, [seeing, storageKey, list]);

  if (seeing || stored === null) return null;
  const known = new Set(stored.split(","));
  const count = ids.filter(id => !known.has(id)).length;
  return count ? <span className="ms-auto rounded-full bg-[#b3261e] px-2 text-xs text-white"><bdi>{count}</bdi></span> : null;
}

// New requests arrive without a page load, so the admin pages reload their data while visible.
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      // Leave the page alone while the admin is filling in a form.
      const typing = document.activeElement?.matches("input, select, textarea");
      if (!typing && document.visibilityState === "visible" && navigator.onLine) router.refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
