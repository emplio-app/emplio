"use client";

import { Button } from "@/components/ui/button";
import { useReloadOnce } from "@/components/reload-once";

export default function Error({ error }: { error: Error & { digest?: string } }) {
  const stay = useReloadOnce(error);
  if (!stay) return null;
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div className="grid max-w-sm justify-items-center gap-3 text-center">
        <p className="text-sm font-medium">This page couldn't load</p>
        <p className="text-sm text-muted-foreground">Reload to try again.</p>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    </div>
  );
}
