"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

// An Allow card's input as a form (approval-card.tsx Edit): every value can change, at any depth. Groups (an
// object) are boxed under their name, lists can gain and lose items, yes/no is a switch, numbers stay numbers.
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

const isGroup = (v: Json): v is { [k: string]: Json } => !!v && typeof v === "object" && !Array.isArray(v);
// "selectedAddressId" and "selected_address_id" as "selected address id"
const nice = (k: string) => k.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
// a new list item shaped like the one before it, its values emptied
const blank = (v: Json): Json =>
  typeof v === "string" ? "" : typeof v === "number" ? 0 : typeof v === "boolean" ? false : v === null ? null : Array.isArray(v) ? [] : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blank(x)]));

export function InputEditor({ value, onChange, name, onRemove }: { value: Json; onChange: (v: Json) => void; name?: string; onRemove?: () => void }) {
  const id = useId();
  const remove = onRemove && (
    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${name ?? "this"}`} onClick={onRemove} className="shrink-0 text-muted-foreground">
      <XIcon />
    </Button>
  );
  if (typeof value === "boolean")
    return (
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
          {name ?? "yes / no"}
        </Label>
        <div className="flex items-center gap-1">
          <Switch id={id} checked={value} onCheckedChange={(c) => onChange(c)} />
          {remove}
        </div>
      </div>
    );
  if (Array.isArray(value) || isGroup(value)) {
    const body = Array.isArray(value) ? (
      <>
        {value.map((item, i) => (
          <InputEditor
            key={i}
            value={item}
            // a group in a list gets its number; a plain value needs none
            name={isGroup(item) || Array.isArray(item) ? String(i + 1) : undefined}
            onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)))}
            onRemove={() => onChange(value.filter((_, j) => j !== i))}
          />
        ))}
        <Button type="button" variant="ghost" size="xs" className="-ml-2 self-start text-muted-foreground" onClick={() => onChange([...value, value.length ? blank(value.at(-1)!) : ""])}>
          <PlusIcon /> Add
        </Button>
      </>
    ) : (
      Object.entries(value).map(([k, x]) => <InputEditor key={k} name={nice(k)} value={x} onChange={(v) => onChange({ ...value, [k]: v })} />)
    );
    if (name === undefined) return <div className="flex flex-col gap-3">{body}</div>;
    return (
      <div role="group" aria-label={name} className="flex flex-col gap-3 rounded-lg border p-3">
        <div className="-my-1 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">{name}</span>
          {remove}
        </div>
        {body}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {name !== undefined && (
        <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
          {name}
        </Label>
      )}
      <div className="flex items-center gap-1">
        <Leaf id={id} value={value} onChange={onChange} />
        {remove}
      </div>
    </div>
  );
}

// one text, number or empty value; text that is long or has lines gets a box that grows
function Leaf({ id, value, onChange }: { id: string; value: string | number | null; onChange: (v: Json) => void }) {
  const [tall] = useState(() => typeof value === "string" && (value.length > 60 || value.includes("\n")));
  // a number as typed, so "1." or an empty box don't snap back while typing
  const [typed, setTyped] = useState(String(value ?? ""));
  useEffect(() => {
    if (typeof value === "number" && Number(typed) !== value) setTyped(String(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  if (typeof value === "number")
    return (
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(Number(e.target.value))) onChange(Number(e.target.value));
        }}
        className="h-8 w-32"
      />
    );
  const Box = tall ? Textarea : Input;
  return <Box id={id} value={value ?? ""} placeholder={value === null ? "empty" : undefined} onChange={(e) => onChange(e.target.value)} className={tall ? "max-h-72 min-h-20" : "h-8"} />;
}
