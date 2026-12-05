import type { HTMLAttributes, ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/cn";

const tones = {
  info: { icon: Info, box: "border-info-line bg-info-soft", text: "text-info" },
  success: { icon: CircleCheck, box: "border-success-line bg-success-soft", text: "text-success" },
  warning: { icon: TriangleAlert, box: "border-warning-line bg-warning-soft", text: "text-warning" },
  danger: { icon: CircleAlert, box: "border-danger-line bg-danger-soft", text: "text-danger" },
  neutral: { icon: Info, box: "border-border bg-muted", text: "text-muted-foreground" },
} as const;

export type NoticeTone = keyof typeof tones;

type NoticeProps = Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  tone?: NoticeTone;
  title?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
};

/** An inline message. Announced politely by default, immediately when the tone is danger. */
export function Notice({ tone = "info", title, action, children, className, onDismiss, role, ...props }: NoticeProps) {
  const { icon: Icon, box, text } = tones[tone];
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border px-3.5 py-3 text-13", box, className)} role={role ?? (tone === "danger" ? "alert" : "status")} {...props}>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", text)} />
      <div className="min-w-0 flex-1 text-foreground">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn("text-pretty", title && "mt-0.5 text-muted-foreground")}>{children}</div>}
      </div>
      {action}
      {onDismiss && (
        <button aria-label="Dismiss" className="-my-1 -mr-1.5 grid size-7 shrink-0 place-items-center rounded-md text-subtle-foreground hover:text-foreground" onClick={onDismiss} type="button">
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}
