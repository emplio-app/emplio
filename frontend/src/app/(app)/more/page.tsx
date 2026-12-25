import { MorePage } from "@/components/more/more-page";

// The app layout renders nothing until the login check finishes, so there is no static shell to validate.
export const instant = false;

export default function Page() {
  return <MorePage />;
}
