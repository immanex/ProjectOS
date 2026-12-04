import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";

type SegmentedProps<Value extends string> = {
  label: string;
  options: ReadonlyArray<{ value: Value; label: ReactNode; icon?: ReactNode }>;
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
};

/** Two to five mutually exclusive choices that apply immediately. Built on radio inputs, so arrow keys work. */
export function Segmented<Value extends string>({ label, options, value, onChange, className }: SegmentedProps<Value>) {
  const name = useId();
  return (
    <div aria-label={label} className={cn("inline-flex max-w-full overflow-x-auto rounded-lg bg-secondary p-0.5 scrollbar-none", className)} role="radiogroup">
      {options.map((option) => (
        <label
          className="relative flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[7px] px-3 text-13 font-medium whitespace-nowrap text-muted-foreground transition-colors select-none hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-sm dark:has-checked:bg-border-strong has-focus-visible:outline-2 has-focus-visible:outline-ring pointer-coarse:h-10 [&_svg]:size-4"
          key={option.value}
        >
          <input checked={option.value === value} className="sr-only" name={name} onChange={() => onChange(option.value)} type="radio" value={option.value} />
          {option.icon}
          {option.label}
        </label>
      ))}
    </div>
  );
}
