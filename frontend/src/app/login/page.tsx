"use client";

// The old sign-in page: signing in happens in the chat now (components/chat/sign-up-chat.tsx). Old links, the apps
// and emails still come here, so it passes on what it was given (?next, ?error, ?invite).
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function LoginPage() {
  const router = useRouter();
  useEffect(() => router.replace(`/chat${location.search}`), [router]);
  return null;
}
