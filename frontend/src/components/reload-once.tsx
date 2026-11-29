"use client";

import { useEffect, useState } from "react";

// #389: a window left open across a release asks for the old version's files, which the release deleted, and the
// page crashes. Reloading picks up the new version, so a crash reloads once by itself; drafts are kept (composer).
// A second crash within a minute isn't a stale window: it stays on the error screen, with Reload.
const KEY = "emplio:reloaded-at";
const AGAIN_MS = 60_000;

export function useReloadOnce(error: Error) {
  const [stay, setStay] = useState(false);
  useEffect(() => {
    console.error(error);
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(KEY) ?? 0);
    } catch {}
    if (Date.now() - last < AGAIN_MS) return setStay(true);
    try {
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {}
    window.location.reload();
  }, [error]);
  return stay;
}
