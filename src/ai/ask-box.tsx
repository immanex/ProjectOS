import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowUp } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";

type AskBoxProps = {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  busy?: boolean;
  autoFocus?: boolean;
  className?: string;
  /** The spoken name of the send button. */
  submitLabel?: string;
  maxLength?: number;
  /** A quieter, shorter box, for places like a chat where it sits at the foot of a panel. */
  compact?: boolean;
  /** Ties the box to a message about it, such as an error. */
  describedBy?: string;
};

/** Phones have no Shift key to hold, so there Enter starts a new line and the button sends. */
const enterSends = () => typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: coarse)").matches;

/** Where questions are typed. It grows with the question, up to about eight lines. */
export function AskBox({ id, label, value, onChange, onSubmit, placeholder, busy = false, autoFocus, className, submitLabel = "Ask", maxLength = 4_000, compact = false, describedBy }: AskBoxProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !enterSends()) return;
    event.preventDefault();
    if (!busy && value.trim()) onSubmit();
  }

  return (
    <form
      className={cn(
        "relative flex items-end border border-input bg-card transition-[border-color,box-shadow] duration-150 focus-within:border-ring focus-within:ring-4 focus-within:ring-ring/15",
        compact ? "rounded-xl shadow-xs" : "rounded-2xl shadow-md",
        className,
      )}
      onSubmit={(event) => { event.preventDefault(); if (!busy && value.trim()) onSubmit(); }}
    >
      <textarea
        aria-describedby={describedBy}
        aria-label={label}
        autoFocus={autoFocus}
        className={cn("flex-1 resize-none bg-transparent pr-2 outline-none", compact ? "max-h-40 min-h-12 py-3 pl-4 text-sm leading-6 max-sm:text-base" : "max-h-52 min-h-14 py-4 pl-5 text-base leading-6")}
        enterKeyHint={enterSends() ? "send" : "enter"}
        id={id}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        ref={ref}
        rows={1}
        value={value}
      />
      <button
        aria-label={submitLabel}
        className={cn(
          "grid shrink-0 place-items-center bg-primary bg-primary-gradient text-white shadow-primary transition hover:brightness-110 active:brightness-95 disabled:bg-secondary disabled:bg-none disabled:text-subtle-foreground disabled:shadow-none",
          compact ? "m-1.5 size-9 rounded-lg" : "m-2 size-10 rounded-xl",
        )}
        disabled={busy || !value.trim()}
        type="submit"
      >
        {busy ? <Spinner className="size-4.5" /> : <ArrowUp aria-hidden="true" className="size-5" />}
      </button>
    </form>
  );
}
