"use client";

import { useEffect, useState } from "react";

export function ServiceWorker() {
  const [hint, setHint] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      ("standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    setHint(!standalone && window.matchMedia("(max-width: 800px)").matches);
  }, []);

  if (!hint) return null;
  return (
    <p className="mx-auto max-w-7xl px-4 pb-6 text-xs text-stone-600">
      Auf dem Handy: im Browser teilen und „Zum Home-Bildschirm“ wählen. Danach öffnet sich die Seite wie eine App.
    </p>
  );
}
