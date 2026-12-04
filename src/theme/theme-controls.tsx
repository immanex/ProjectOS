import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";
import { useTheme, type ThemePreference } from "./theme";

const options = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

/** Compact switcher for navigation bars. */
export function ThemeMenu({ className, align = "end" }: { className?: string; align?: "start" | "end" }) {
  const { preference, resolved, setPreference } = useTheme();
  const Icon = resolved === "dark" ? Moon : Sun;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-label={`Theme: ${preference}`} className={className} size="icon" variant="ghost"><Icon aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-40">
        <DropdownMenuRadioGroup onValueChange={(value) => setPreference(value as ThemePreference)} value={preference}>
          {options.map(({ value, label, icon: OptionIcon }) => (
            <DropdownMenuRadioItem key={value} value={value}><OptionIcon aria-hidden="true" />{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemePreview({ theme, className }: { theme: "light" | "dark"; className?: string }) {
  return (
    <span className={cn("flex h-full w-full bg-background", className)} data-theme={theme}>
      <span className="flex w-1/4 flex-col gap-1 border-r bg-sidebar p-2">
        <span className="h-1.5 w-3 rounded-full bg-primary" />
        <span className="mt-1 h-1 w-full rounded-full bg-border-strong" />
        <span className="h-1 w-2/3 rounded-full bg-border-strong" />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-2.5">
        <span className="h-1.5 w-1/2 rounded-full bg-foreground/80" />
        <span className="mt-0.5 flex-1 rounded border bg-card" />
      </span>
    </span>
  );
}

/** The full choice, with previews, for Settings. */
export function ThemePicker() {
  const { preference, setPreference } = useTheme();
  return (
    <div aria-label="Theme" className="grid max-w-xl grid-cols-3 gap-3" role="radiogroup">
      {options.map(({ value, label }) => (
        <label className="group grid gap-2 text-13 font-medium select-none" key={value}>
          <input checked={preference === value} className="sr-only" name="theme" onChange={() => setPreference(value)} type="radio" value={value} />
          <span aria-hidden="true" className="relative block h-20 overflow-hidden rounded-lg border border-border-strong transition-shadow group-hover:border-input group-has-checked:border-primary group-has-checked:ring-3 group-has-checked:ring-primary/20 group-has-focus-visible:outline-2 group-has-focus-visible:outline-offset-2 group-has-focus-visible:outline-ring">
            {value === "system" ? (
              <>
                <ThemePreview theme="light" />
                <ThemePreview className="absolute inset-0 [clip-path:polygon(58%_0,100%_0,100%_100%,42%_100%)]" theme="dark" />
              </>
            ) : <ThemePreview theme={value} />}
          </span>
          <span className="text-muted-foreground group-has-checked:text-foreground">{label}</span>
        </label>
      ))}
    </div>
  );
}
