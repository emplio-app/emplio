"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { COUNTRIES, countryOf } from "@/lib/countries";

// the sign-in page's and the sign-up chat's (chat/sign-up-chat.tsx) number box and checks

// never "Bad Request" or "Failed to fetch": the server's own words when it has them, else plain ones
export const plain = (error: Error | null) => {
  if (!error) return null;
  if (/fetch|network|load failed/i.test(error.message)) return "Can't reach Emplio. Check your internet and try again.";
  if (/^(bad request|unauthorized|forbidden|not found|internal server error|too many requests|something went wrong)$/i.test(error.message) || /^body\//.test(error.message))
    return "That didn't work. Check what you typed and try again.";
  return error.message;
};

// Indian numbers by default; the flag opens a searchable list of every country, the number goes on a number pad
export function PhoneInput({ id, country, setCountry, value, setValue, autoFocus }: { id: string; country: string; setCountry: (iso: string) => void; value: string; setValue: (v: string) => void; autoFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const c = countryOf(country);
  return (
    <div className="flex h-12 w-full items-center rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={`Country: ${c.name}, +${c.dial}`}
          className="flex h-full shrink-0 items-center gap-1.5 rounded-l-lg border-r border-input pr-2.5 pl-3 text-base outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
        >
          <span className="text-xl leading-none">{c.flag}</span>
          <span className="tabular-nums">+{c.dial}</span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command>
            <CommandInput placeholder="Search country or code" />
            <CommandList className="max-h-72">
              <CommandEmpty>No country found.</CommandEmpty>
              <CommandGroup>
                {COUNTRIES.map((o) => (
                  <CommandItem
                    key={o.iso}
                    value={`${o.name} +${o.dial} ${o.iso}`}
                    onSelect={() => {
                      setCountry(o.iso);
                      setOpen(false);
                      // straight back to the number
                      requestAnimationFrame(() => document.getElementById(id)?.focus());
                    }}
                    className="gap-2.5 py-2"
                  >
                    <span className="text-lg leading-none">{o.flag}</span>
                    <span className="flex-1 truncate">{o.name}</span>
                    <span className="text-muted-foreground tabular-nums">+{o.dial}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        required
        autoFocus={autoFocus}
        value={value}
        // pasted "+91 98765 43210" or "098765 43210": just the number
        onChange={(e) => {
          const max = country === "IN" ? 10 : 14;
          let d = e.target.value.replace(/\D/g, "");
          if (d.length > max && d.startsWith(c.dial)) d = d.slice(c.dial.length);
          setValue(d.replace(/^0+/, "").slice(0, max));
        }}
        placeholder={country === "IN" ? "98765 43210" : "Mobile number"}
        className="h-full min-w-0 flex-1 bg-transparent px-3 text-base tracking-wide outline-none placeholder:text-muted-foreground"
      />
    </div>
  );
}
// an Indian mobile number is 10 digits starting 6 to 9; elsewhere the server checks
export const phoneProblem = (country: string, digits: string) =>
  country === "IN" && !/^[6-9]\d{9}$/.test(digits) ? "Enter your 10-digit mobile number." : digits.length < 6 ? "Enter your full mobile number." : null;

