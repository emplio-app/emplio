import { Building2Icon, ClipboardListIcon, HouseIcon, MoreHorizontalIcon } from "lucide-react";

// The whole menu, the same four beside a computer's page and under a phone's. A chat or a job counts as Home; every
// page not named here is under More.
export const MENU = [
  { href: "/home", label: "Home", icon: HouseIcon, tip: "home", at: ["/home", "/chat", "/chats", "/jobs"] },
  { href: "/tasks", label: "Tasks", icon: ClipboardListIcon, tip: "work", at: ["/tasks"] },
  { href: "/clients", label: "Clients", icon: Building2Icon, tip: "clients", at: ["/clients"] },
  { href: "/more", label: "More", icon: MoreHorizontalIcon, tip: "more", at: [] as string[] },
];
export const menuAt = (pathname: string) => MENU.find((m) => m.at.some((p) => pathname === p || pathname.startsWith(`${p}/`))) ?? MENU[3]!;
export const isMenuPage = (pathname: string) => MENU.some((m) => m.href === pathname);
