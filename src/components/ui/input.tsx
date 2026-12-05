import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/cn";

const control =
  "w-full min-w-0 rounded-lg border border-input bg-card text-sm text-foreground shadow-xs transition-[border-color,box-shadow] duration-150 outline-none hover:border-subtle-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:bg-muted disabled:text-subtle-foreground disabled:shadow-none aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20 max-sm:text-base";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input className={cn(control, "h-10 px-3", className)} ref={ref} {...props} />;
});

export const SearchInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { containerClassName?: string }>(function SearchInput(
  { className, containerClassName, ...props },
  ref,
) {
  return (
    <div className={cn("relative", containerClassName)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle-foreground" />
      <input className={cn(control, "h-10 pr-3 pl-9 [&::-webkit-search-cancel-button]:appearance-none", className)} ref={ref} type="search" {...props} />
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea className={cn(control, "min-h-24 px-3 py-2.5 leading-normal", className)} ref={ref} {...props} />;
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { containerClassName?: string; controlSize?: "sm" | "md" };

/** A native select, so it keeps the platform picker on phones and full keyboard support everywhere. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, containerClassName, controlSize = "md", children, ...props }, ref) {
  return (
    <div className={cn("relative w-full", containerClassName)}>
      <select className={cn(control, "appearance-none truncate pr-9 pl-3", controlSize === "sm" ? "h-8 text-13 pointer-coarse:h-10" : "h-10", className)} ref={ref} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-subtle-foreground" />
    </div>
  );
});

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/** On or off for a setting that takes effect when saved or straight away. A checkbox underneath, announced as a switch. */
export const Switch = forwardRef<HTMLInputElement, CheckboxProps>(function Switch({ className, ...props }, ref) {
  return (
    <span className={cn("relative inline-flex h-5 w-9 shrink-0", className)}>
      <input
        className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-full bg-border-strong transition-colors outline-none checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
        ref={ref}
        role="switch"
        type="checkbox"
        {...props}
      />
      <span aria-hidden="true" className="pointer-events-none absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-sm transition-transform duration-150 peer-checked:translate-x-4" />
    </span>
  );
});

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ className, ...props }, ref) {
  return (
    <span className={cn("relative inline-grid size-[1.125rem] shrink-0 place-items-center", className)}>
      <input
        className="peer size-full appearance-none rounded-[5px] border border-input bg-card shadow-xs transition-colors checked:border-primary checked:bg-primary hover:border-primary disabled:opacity-50"
        ref={ref}
        type="checkbox"
        {...props}
      />
      <svg aria-hidden="true" className="pointer-events-none absolute size-3 scale-75 text-white opacity-0 transition duration-150 peer-checked:scale-100 peer-checked:opacity-100" fill="none" viewBox="0 0 12 12">
        <path d="m2.4 6.3 2.4 2.4 4.8-5.2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
      </svg>
    </span>
  );
});
