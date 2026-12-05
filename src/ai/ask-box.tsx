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
};

/** Phones have no Shift key to hold, so there Enter starts a new line and the button sends. */
const enterSends = () => typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: coarse)").matches;

/** Where questions are typed. It grows with the question, up to about eight lines. */
export function AskBox({ id, label, value, onChange, onSubmit, placeholder, busy = false, autoFocus, className }: AskBoxProps) {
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
      className={cn("relative flex items-end rounded-2xl border border-input bg-card shadow-md transition-[border-color,box-shadow] duration-150 focus-within:border-ring focus-within:ring-4 focus-within:ring-ring/15", className)}
      onSubmit={(event) => { event.preventDefault(); if (!busy && value.trim()) onSubmit(); }}
    >
      <textarea
        aria-label={label}
        autoFocus={autoFocus}
        className="max-h-52 min-h-14 flex-1 resize-none bg-transparent py-4 pr-2 pl-5 text-base leading-6 outline-none"
        enterKeyHint={enterSends() ? "send" : "enter"}
        id={id}
        maxLength={4_000}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        ref={ref}
        rows={1}
        value={value}
      />
      <button
        aria-label="Ask"
        className="m-2 grid size-10 shrink-0 place-items-center rounded-xl bg-primary bg-primary-gradient text-white shadow-primary transition hover:brightness-110 active:brightness-95 disabled:bg-secondary disabled:bg-none disabled:text-subtle-foreground disabled:shadow-none"
        disabled={busy || !value.trim()}
        type="submit"
      >
        {busy ? <Spinner className="size-4.5" /> : <ArrowUp aria-hidden="true" className="size-5" />}
      </button>
    </form>
  );
}
