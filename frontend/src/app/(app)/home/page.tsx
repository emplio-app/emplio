import { Suspense } from "react";
import { HomePage } from "@/components/home/home-page";

// The app layout renders nothing until the login check finishes, so there is no static shell to validate.
export const instant = false;

export default function Page() {
  // the open tab is in the address, read on the client
  return (
    <Suspense>
      <HomePage />
    </Suspense>
  );
}
