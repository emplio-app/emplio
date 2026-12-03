"use client";

import { useQuery } from "@tanstack/react-query";
import type { Automation } from "@emplio/shared";
import { Building2Icon, ChevronRightIcon, ClockIcon, ZapIcon } from "lucide-react";
import { useState } from "react";
import { AutomationsDialog } from "@/components/chat/automations-dialog";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { api, useMe } from "@/lib/api";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const time = (h: string, m: string) => new Date(2000, 0, 1, +h, +m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// A schedule in plain words for the common shapes; the rest just "On a schedule".
// ponytail: five cron shapes cover what Emplio writes; a cron library if owners see "On a schedule" often
export function everyWords(cron: string) {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  if (!m || !h || !/^\d+$/.test(m) || !/^\d+$/.test(h)) return "On a schedule";
  const at = time(h, m);
  if (/^\d+$/.test(dom!) && /^\d+$/.test(mon!) && dow === "*")
    return `Every year on ${new Date(2000, +mon! - 1, +dom!).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  if (/^\d+$/.test(dom!) && /^\d+(,\d+){3}$/.test(mon!) && dow === "*") return `Every quarter on day ${dom}`;
  if (mon !== "*") return "On a schedule";
  if (dom === "*" && dow === "*") return `Every day at ${at}`;
  if (dom === "*" && dow === "1-5") return `Weekdays at ${at}`;
  if (dom === "*" && /^[0-6]$/.test(dow!)) return `Every ${DAYS[+dow!]} at ${at}`;
  if (/^\d+$/.test(dom!) && dow === "*") return `Monthly on day ${dom} at ${at}`;
  return "On a schedule";
}

const whenWords = (a: Automation) =>
  a.when === "schedule"
    ? everyWords(a.schedule ?? "")
    : a.when === "new client"
      ? "For each new client"
      : `When ${(a.trigger ?? "").replace(/^([a-z]+)\./, "$1: ").replace(/_/g, " ")}`;

// The work that repeats or waits for an event (automations underneath), folded under the tasks; each run is a task.
export function Repeating() {
  const { data: me } = useMe();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const { data } = useQuery({ queryKey: ["automations"], queryFn: () => api<Automation[]>("/automations") });
  const list = (data ?? []).filter((a) => a.enabled && !a.error && a.when !== "manual");
  if (!list.length) return null;
  return (
    <section className="grid gap-1">
      <button
        type="button"
        onClick={() => setShown(!shown)}
        className="flex items-center gap-1.5 justify-self-start px-2 pb-1 text-sm text-muted-foreground hover:text-foreground"
      >
        Scheduled · {list.length}
        <ChevronRightIcon className={cn("size-4 transition-transform", shown && "rotate-90")} />
      </button>
      <Collapsible open={shown}><CollapsibleContent><ul>
        {list.map((a) => (
          <li key={a.name}>
            <button
              type="button"
              onClick={() => setOpen(true)}
              disabled={me?.workspaces[0]?.role === "member"}
              className="flex w-full min-w-0 items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted disabled:hover:bg-transparent"
            >
              {a.when === "schedule" ? <ClockIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" /> : <ZapIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.95rem] font-medium leading-snug">{a.process ? `Start ${a.process}` : a.prompt.split("\n")[0]}</span>
                <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                  <span className="truncate">
                    {whenWords(a)}
                    {a.agent ? ` · ${a.agent}` : a.who ? ` · ${a.who}` : ""}
                  </span>
                  {a.clients && (
                    <Badge variant="secondary">
                      <Building2Icon className="text-muted-foreground" />
                      {a.clients.includes("*") ? "Each active client" : `For ${a.clients.length} client${a.clients.length === 1 ? "" : "s"}`}
                    </Badge>
                  )}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul></CollapsibleContent></Collapsible>
      <AutomationsDialog open={open} onOpenChange={setOpen} />
    </section>
  );
}
