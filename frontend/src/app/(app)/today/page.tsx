import { redirect } from "next/navigation";

// Today is the first view of the Tasks page now; old links and saved tabs land there.
export default function Page() {
  redirect("/tasks");
}
