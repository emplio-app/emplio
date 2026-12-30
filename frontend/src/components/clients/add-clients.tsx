"use client";

import type { FoundClient } from "@emplio/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, ImageUpIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useBack } from "@/lib/last-page";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/home/field";
import { many } from "@/components/home/rows";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, clientsQueryKey, recordsQueryKey } from "@/lib/api";
import { cn } from "@/lib/utils";

// phones turn their own photo format into one of these when only these are asked for
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,.pdf,.xlsx,.xls,.ods,.csv,.tsv";
const MAX_FILES = 10;
type Picked = FoundClient & { on: boolean };
type Body = { text: string } | { file: string } | { sheets: string[][][] };
const read = (body: Body) => api<{ clients: FoundClient[]; plain: boolean }>("/clients/read", body);

const base64 = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok((r.result as string).split(",")[1] ?? "");
    r.onerror = () => fail(new Error("I couldn't open that file."));
    r.readAsDataURL(blob);
  });
// a phone's photo is 5 to 10 MB; this size reads just as well and goes up in a second
async function small(file: File): Promise<Blob> {
  const image = file.type.startsWith("image/") ? await createImageBitmap(file).catch(() => null) : null;
  if (!image) return file;
  const scale = Math.min(1, 2200 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return (await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.88))) ?? file;
}
// a spreadsheet's cells as text, read here; anything else goes up as it is
async function bodyOf(file: File): Promise<Body> {
  if (/\.(xlsx|xls|ods|csv|tsv)$/i.test(file.name)) {
    const XLSX = await import("xlsx");
    const book = XLSX.read(await file.arrayBuffer(), { type: "array", sheetRows: 2000 });
    return { sheets: book.SheetNames.slice(0, 8).map((n) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[n]!, { header: 1, raw: false, defval: "" }).map((r) => r.slice(0, 100).map((v) => String(v).slice(0, 2000)))) };
  }
  const blob = await small(file);
  if (blob.size > 14 * 1024 * 1024) throw new Error("That file is too big. Try one under 14 MB.");
  return { file: await base64(blob) };
}

// One box for whatever they have: a photo, a file, a pasted list, or names typed in
export function AddClients() {
  const router = useRouter();
  const goBack = useBack("/clients");
  const queryClient = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [found, setFound] = useState<Picked[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (clients: FoundClient[]) => api<{ added: number; problems: string[] }>("/clients/many", { clients: clients.map(({ name, contact, phone, email, details }) => ({ name, contact, phone, email, details })) }),
    onSuccess: async ({ added, problems }) => {
      await Promise.all([clientsQueryKey, recordsQueryKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      toast(added ? `Added ${many(added, "client")}` : "They were there already", { description: problems.slice(0, 3).join("\n") || undefined });
      router.push("/clients");
    },
    onError: (e) => setProblem(e.message),
  });
  const tell = useMutation({
    mutationFn: () => read({ text }),
    // names picked out of what they wrote are worth a look first; a plain list is just what they typed
    onSuccess: ({ clients, plain }) => (plain ? add.mutate(clients) : setFound(clients.map((c) => ({ ...c, on: !c.already })))),
    onError: (e) => setProblem(e.message),
  });
  const busy = add.isPending || tell.isPending;

  const readFiles = async (files: File[]) => {
    if (!files.length || busy || reading) return;
    if (files.length > MAX_FILES) return setProblem(`${MAX_FILES} files at a time, please.`);
    setProblem(null);
    const all = new Map<string, Picked>();
    const problems: string[] = [];
    for (const [i, file] of files.entries()) {
      setReading(files.length > 1 ? `Reading ${i + 1} of ${files.length}` : "Finding the clients");
      try {
        for (const c of (await read(await bodyOf(file))).clients) if (!all.has(c.name.toLowerCase())) all.set(c.name.toLowerCase(), { ...c, on: !c.already });
      } catch (e) {
        problems.push(files.length > 1 ? `${file.name}: ${(e as Error).message}` : (e as Error).message);
      }
    }
    setReading(null);
    if (all.size) setFound([...all.values()]);
    if (problems.length) setProblem(problems.join(" "));
  };
  // always the newest one, for the listeners below
  const latest = useRef(readFiles);
  useEffect(() => void (latest.current = readFiles));

  // on a computer: dropped anywhere on the page, or a screenshot pasted
  useEffect(() => {
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setOver(e.type === "dragover");
      if (e.type === "drop") void latest.current([...e.dataTransfer.files]);
    };
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      // cells copied from Excel bring a picture of themselves along: the text is better
      if (!files.length || e.clipboardData?.getData("text")) return;
      e.preventDefault();
      void latest.current(files);
    };
    const types = ["dragover", "dragleave", "drop"] as const;
    for (const t of types) window.addEventListener(t, drag);
    window.addEventListener("paste", paste);
    return () => {
      for (const t of types) window.removeEventListener(t, drag);
      window.removeEventListener("paste", paste);
    };
  }, []);

  const wrong = problem && (
    <p role="alert" className="text-destructive">
      {problem}
    </p>
  );
  const on = found?.filter((c) => c.on && c.name.trim()) ?? [];
  const change = (i: number, c: Partial<Picked>) => setFound(found!.map((x, n) => (n === i ? { ...x, ...c } : x)));
  return (
    <div className="under-tabs relative min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-5 pt-4 pb-4 text-base md:pt-14">
        <div className="-ml-2 flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Back" onClick={goBack}>
            <ArrowLeftIcon className="size-5.5" />
          </Button>
          <h1 className="text-2xl font-bold md:text-3xl">Add clients</h1>
        </div>
        {found ? (
          <div>
            <p className="font-heading text-2xl font-semibold">Found {many(found.length, "client")}</p>
            <p className="mt-1 text-lg text-muted-foreground">Fix a name by tapping it. Untick what isn&apos;t a client.</p>
            {wrong}
            <ul className="mt-3">
              {found.map((c, i) => (
                <li key={i} className={cn("flex items-center gap-3 border-b py-2", !c.on && "opacity-60")}>
                  <Checkbox className="size-6" checked={c.on} onCheckedChange={(v) => change(i, { on: !!v })} aria-label={`Add ${c.name}`} />
                  <div className="min-w-0 flex-1">
                    <Input value={c.name} onChange={(e) => change(i, { name: e.target.value })} aria-label="Client's name" className="h-9 border-transparent px-1.5 text-lg font-semibold shadow-none md:text-lg dark:bg-transparent" />
                    <p className="truncate px-1.5 text-muted-foreground">{c.already ? "Already added" : [c.contact, c.phone, c.email, ...Object.values(c.details)].filter(Boolean).join(", ") || "Only the name"}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="sticky bottom-0 mt-4 flex gap-2 bg-background py-3">
              <Button variant="secondary" className="h-14 px-5 text-lg" onClick={() => (setFound(null), setProblem(null))}>
                Back
              </Button>
              <Button className="h-14 flex-1 text-lg font-semibold" disabled={!on.length || busy} onClick={() => add.mutate(on)}>
                {busy ? <Spinner className="size-6" /> : on.length ? `Add ${many(on.length, "client")}` : "Tick who to add"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => (void readFiles([...(e.target.files ?? [])]), (e.target.value = ""))} />
            <Button
              variant="outline"
              className={cn("h-auto min-h-44 w-full flex-col gap-1 rounded-2xl border-2 border-dashed border-input bg-card p-5 whitespace-normal", over && "border-primary bg-primary/10")}
              onClick={() => !busy && !reading && picker.current?.click()}
            >
              {reading ? <Spinner className="size-9 text-primary" /> : <ImageUpIcon className="size-9 text-primary" />}
              <span className="mt-2 text-xl font-semibold">{reading ?? (over ? "Drop it" : "Photo, Excel or PDF")}</span>
              <span className="text-base font-normal text-muted-foreground">{reading ? "This can take half a minute." : "Your register, a list, visiting cards. Emplio picks out the names and numbers."}</span>
            </Button>
            {wrong}
            <form
              className="mt-2 flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                setProblem(null);
                if (text.trim() && !busy && !reading) tell.mutate();
              }}
            >
              <Field input={{ label: "Or just type or say their names", kind: "long", options: [] }} value={text} onChange={setText} />
              {text.trim() && (
                <Button type="submit" className="h-14 text-lg font-semibold" disabled={busy}>
                  {busy ? <Spinner className="size-6" /> : "Add"}
                </Button>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}
