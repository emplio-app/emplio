import { SearchIcon, XIcon } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// What every list in the app is made of: a line, a heading over some, and a word to tap under them
export const row = "flex w-full items-center gap-3 border-b py-3.5 text-left text-base";
export const Heading = ({ children }: { children: React.ReactNode }) => <h2 className="mt-7 mb-1 font-sans text-base font-medium tracking-normal text-muted-foreground first:mt-2">{children}</h2>;

// Its words line up with the list's; what shows under the pointer reaches out past them
export const TextButton = ({ className, ...props }: React.ComponentProps<typeof Button>) => (
  <Button variant="ghost" {...props} className={cn("mt-2 -ml-3 h-11 gap-2 self-start px-3 text-lg font-semibold text-primary hover:bg-primary/10 hover:text-primary dark:hover:bg-primary/15", className)} />
);

export const Nothing = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="py-12">
    <p className="font-heading text-2xl font-semibold">{title}</p>
    {children && <p className="mt-1 text-lg text-muted-foreground">{children}</p>}
  </div>
);

// Enter here only searches: it never sends the form around it
// quiet: small, at the end of a heading's line, for a page whose main thing is something else
export const Search = ({ label, value, onChange, quiet }: { label: string; value: string; onChange: (q: string) => void; quiet?: boolean }) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn("relative", quiet && "shrink-0")}>
      <SearchIcon className={cn("pointer-events-none absolute text-muted-foreground", quiet ? "top-3.5 left-3 size-4" : "top-3.5 left-3.5 size-5")} />
      <Input ref={input} type="search" aria-label={label} placeholder={label} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => (e.key === "Enter" && e.preventDefault(), e.key === "Escape" && value && (e.stopPropagation(), onChange("")))} className={cn("[&::-webkit-search-cancel-button]:hidden", quiet ? cn("h-11 rounded-full border-transparent bg-transparent pl-9 text-base transition-[width] focus:w-52 focus:pr-10 focus-visible:border-input focus-visible:ring-0 md:text-base dark:bg-transparent", value ? "w-52 pr-10" : "w-28 pr-0") : "h-12 bg-card pr-12 pl-11 text-lg md:text-lg")} />
      {value && (
        <Button variant="ghost" size="icon" aria-label="Clear search" onClick={() => (onChange(""), input.current?.focus())} className={cn("absolute rounded-full text-muted-foreground", quiet ? "top-1 right-1 size-9" : "top-1 right-1 size-10")}>
          <XIcon />
        </Button>
      )}
    </div>
  );
};

export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
