"use client";

import { useEffect } from "react";

const changed = "marketplace:notifications-changed";

export function notifyReadChange() {
  window.dispatchEvent(new Event(changed));
  try {
    localStorage.setItem(changed, crypto.randomUUID());
  } catch {
    // Private browsing may block storage. Focus and polling still refresh.
  }
}

export function useNotificationSync(refresh: () => Promise<void>) {
  useEffect(() => {
    const update = () => void refresh().catch(() => undefined);
    const sync = (event: StorageEvent) => {
      if (event.key === changed) update();
    };
    const timeout = window.setTimeout(update, 0);
    const interval = window.setInterval(() => {
      if (!document.hidden) update();
    }, 30000);
    window.addEventListener(changed, update);
    window.addEventListener("focus", update);
    window.addEventListener("storage", sync);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
      window.removeEventListener(changed, update);
      window.removeEventListener("focus", update);
      window.removeEventListener("storage", sync);
    };
  }, [refresh]);
}
