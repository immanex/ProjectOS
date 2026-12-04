import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";

export type FieldControlProps = {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

type FieldProps = {
  label: ReactNode;
  /** Receives the id and ARIA wiring. Spread it onto the control. */
  children: (control: FieldControlProps) => ReactNode;
  className?: string;
  error?: string | null;
  hint?: ReactNode;
  /** Sits opposite the label, for example a "Forgot password?" link. */
  aside?: ReactNode;
  optional?: boolean;
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean;
};

export function Field({ label, children, className, error, hint, aside, optional = false, hideLabel = false }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");

  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <div className={cn("flex items-baseline justify-between gap-3", hideLabel && !aside && "sr-only")}>
        <label className={cn("text-13 font-semibold text-foreground", hideLabel && "sr-only")} htmlFor={id}>{label}</label>
        {optional && <span aria-hidden="true" className="text-xs text-subtle-foreground">Optional</span>}
        {aside}
      </div>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy || undefined })}
      {hint && <p className="text-13 text-muted-foreground" id={hintId}>{hint}</p>}
      {error && <p className="text-13 font-medium text-danger" id={errorId} role="alert">{error}</p>}
    </div>
  );
}
