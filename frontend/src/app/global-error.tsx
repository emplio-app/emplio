"use client";

import { useReloadOnce } from "@/components/reload-once";

// The root layout itself failed, so none of its styles are here: plain markup only.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const stay = useReloadOnce(error);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100dvh", margin: 0 }}>
        {stay && (
          <div style={{ textAlign: "center" }}>
            <p>This page couldn't load</p>
            <button type="button" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        )}
      </body>
    </html>
  );
}
