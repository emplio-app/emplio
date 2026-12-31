import { Suspense } from "react";
import { ChatsPage } from "@/components/chat/chats-page";

// The app layout renders nothing until the login check finishes, so there is no static shell to validate.
export const instant = false;

export default function Page() {
  // a job done for many clients is in the address, read on the client
  return (
    <Suspense>
      <ChatsPage />
    </Suspense>
  );
}
