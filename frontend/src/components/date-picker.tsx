"use client";

import { CalendarIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { dayText, toDate } from "@/lib/when";

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const asValue = (d: Date) => d.toLocaleDateString("en-CA");

// Picks a day, as YYYY-MM-DD ("" for none): the usual ones in a tap, any other on the calendar. One tap picks and closes.
export function DatePicker({ value, onChange, label, id, className }: { value: string; onChange: (v: string) => void; label: string; id?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };
  const today = inDays(0);
  const quick = [
    { name: "Today", value: asValue(today) },
    { name: "Tomorrow", value: asValue(inDays(1)) },
    // the Monday after this week
    { name: "Next week", value: asValue(inDays((8 - today.getDay()) % 7 || 7)) },
    { name: "No date", value: "" },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button id={id} variant="outline" aria-label={`${label}: ${value ? dayText(value) : "no date"}`} className={cn("h-11 justify-start gap-2 px-3 font-normal", !value && "text-muted-foreground", className)} />}
      >
        <CalendarIcon className="text-muted-foreground" />
        <span className="truncate">{value ? dayText(value) : "Pick a day"}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-(--available-height) w-auto gap-2 overflow-y-auto rounded-xl p-3">
        <div className="grid grid-cols-2 gap-2">
          {quick.map((q) => (
            <Button key={q.name} variant={q.value === value ? "default" : "secondary"} aria-pressed={q.value === value} className="h-10" onClick={() => pick(q.value)}>
              {q.name}
            </Button>
          ))}
        </div>
        <Calendar
          mode="single"
          required
          selected={value ? toDate(value) : undefined}
          defaultMonth={value ? toDate(value) : undefined}
          onSelect={(d) => pick(asValue(d))}
          disabled={{ before: today }}
          classNames={{ month: "flex w-full flex-col gap-2", week: "mt-1 flex w-full", today: "rounded-(--cell-radius) bg-muted" }}
          className="p-0 [--cell-size:--spacing(9)]"
        />
      </PopoverContent>
    </Popover>
  );
}
