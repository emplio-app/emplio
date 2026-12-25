"use client";

import type { Task } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RepeatIcon, RotateCcwIcon } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { SAY_TEXT } from "@/components/chat/attachments";
import { useDraft } from "@/components/chat/draft";
import { useConfirm } from "@/components/confirm";
import { RepeatDialog, StartJobDialog } from "@/components/home/job-dialogs";
import { everyWords } from "@/lib/every-words";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { api, savedJobsQueryKey, useAutomations, useMe, useSavedJobs } from "@/lib/api";

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="grid gap-2">
    <h2 className="font-sans text-sm font-medium tracking-normal text-muted-foreground">{title}</h2>
    {children}
  </section>
);

// How Emplio does a job: read here, changed by saying what should be different
export function JobPage() {
  const key = decodeURIComponent(useParams<{ key: string }>().key);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { newDraft } = useDraft();
  const jobs = useSavedJobs();
  const automation = useAutomations().data?.find((a) => a.job === key);
  const owner = useMe().data?.workspaces[0]?.role !== "member";
  const [open, setOpen] = useState<"start" | "repeat" | null>(null);
  const [change, setChange] = useState("");
  const [dialog, confirm] = useConfirm();
  const remove = useMutation({
    mutationFn: () => api(`/saved-jobs/${encodeURIComponent(key)}`, undefined, "DELETE"),
    onSuccess: async () => {
      router.push("/home");
      await queryClient.invalidateQueries({ queryKey: savedJobsQueryKey });
    },
    onError: (e) => toast.error(e.message),
  });
  const job = jobs.data?.find((j) => j.key === key);
  const shut = (o: boolean) => o || setOpen(null);
  return (
    <div className="under-tabs min-h-0 flex-1 overflow-y-auto">
      <header className="flex h-14 items-center px-3 md:absolute">
        <SidebarTrigger />
      </header>
      <div className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-7 px-4 pb-4 md:pt-14">
        {!jobs.data ? (
          <Skeleton className="h-40" />
        ) : !job ? (
          <p className="py-14 text-center text-muted-foreground">This job isn't here any more.</p>
        ) : (
          <>
            <div className="grid gap-4">
              <div>
                <h1 className="text-2xl font-semibold">{job.name}</h1>
                {job.hint && <p className="text-muted-foreground">{job.hint}</p>}
              </div>
              <Button size="lg" className="h-12 justify-self-start px-8 text-base max-sm:w-full" onClick={() => setOpen("start")}>
                Start
              </Button>
            </div>
            {owner && (
              <Part title="When">
                <div className="flex items-center justify-between gap-3">
                  <p>{automation?.enabled ? everyWords(automation.schedule ?? "") : "Only when you start it"}</p>
                  <Button variant="outline" className="h-10" onClick={() => setOpen("repeat")}>
                    {automation ? "Change" : "Repeat"}
                  </Button>
                </div>
              </Part>
            )}
            <Part title="How Emplio does it">
              <p className="leading-relaxed whitespace-pre-line">{job.brief}</p>
            </Part>
            {job.skills.length > 0 && (
              <Part title="Skills it uses">
                <p>{job.skills.map((s) => s.replace(/[-_]/g, " ")).join(", ")}</p>
              </Part>
            )}
            {job.mine && (
              <Part title="Want it done differently?">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!change.trim()) return;
                    sessionStorage.setItem(SAY_TEXT, `Change how you do the saved job "${job.name}": ${change.trim()}`);
                    newDraft();
                    router.push("/chat");
                  }}
                >
                  <Input value={change} onChange={(e) => setChange(e.target.value)} placeholder="Keep it to two pages" aria-label="What should change" className="h-11" />
                  <Button type="submit" variant="outline" className="h-11" disabled={!change.trim()}>
                    Tell Emplio
                  </Button>
                </form>
              </Part>
            )}
            {job.mine && (
              <Button
                variant="ghost"
                className="justify-self-start text-muted-foreground"
                onClick={() => confirm({ title: "Delete this job?", description: "It goes from Home. Work already done stays.", onConfirm: () => remove.mutate() })}
              >
                Delete job
              </Button>
            )}
            <StartJobDialog job={job} open={open === "start"} onOpenChange={shut} />
            <RepeatDialog job={job} open={open === "repeat"} onOpenChange={shut} />
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}

// Under a finished job's chat
export function DoAgain({ task }: { task: Task }) {
  const job = useSavedJobs().data?.find((j) => j.key === task.job);
  const owner = useMe().data?.workspaces[0]?.role !== "member";
  const [open, setOpen] = useState<"start" | "repeat" | null>(null);
  if (!job) return null;
  const shut = (o: boolean) => o || setOpen(null);
  return (
    <div className="mb-2 flex gap-2">
      <Button variant="outline" className="h-10 rounded-full bg-card" onClick={() => setOpen("start")}>
        <RotateCcwIcon />
        Do it again
      </Button>
      {owner && (
        <Button variant="outline" className="h-10 rounded-full bg-card" onClick={() => setOpen("repeat")}>
          <RepeatIcon />
          Repeat
        </Button>
      )}
      <StartJobDialog job={job} client={task.client ?? undefined} open={open === "start"} onOpenChange={shut} />
      <RepeatDialog job={job} client={task.client ?? undefined} open={open === "repeat"} onOpenChange={shut} />
    </div>
  );
}
