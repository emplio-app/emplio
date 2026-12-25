import { Suspense } from "react";
import { Knowledge } from "@/components/knowledge/knows-page";

// The app layout renders nothing until the login check finishes, so there is no static shell to validate.
export const instant = false;

export default function Page() {
  // it reads the URL on the client, so it needs a Suspense boundary for the static shell.
  return (
    <Suspense>
      <Knowledge />
    </Suspense>
  );
}
