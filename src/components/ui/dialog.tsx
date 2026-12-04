import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

type DialogContentProps = {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Pinned below the scrolling body. */
  footer?: ReactNode;
  className?: string;
  size?: "sm" | "md" | "lg";
  /** Hide the corner button while something is in flight and closing would lose it. */
  hideClose?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  role?: "dialog" | "alertdialog";
};

const widths = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl" };

/** Centred on larger screens, a bottom sheet on phones. Long content scrolls inside it. */
export function DialogContent({ title, description, children, footer, className, size = "md", hideClose = false, onOpenAutoFocus, role }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:animate-in data-[state=open]:fade-in" />
      <DialogPrimitive.Content
        {...(description ? {} : { "aria-describedby": undefined })}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[92svh] flex-col rounded-t-2xl border bg-popover text-popover-foreground shadow-lg outline-none duration-200 sm:inset-x-4 sm:top-1/2 sm:bottom-auto sm:mx-auto sm:max-h-[min(46rem,calc(100svh-4rem))] sm:-translate-y-1/2 sm:rounded-2xl",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:animate-in data-[state=open]:fade-in max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:slide-in-from-bottom sm:data-[state=closed]:zoom-out-[0.98] sm:data-[state=open]:zoom-in-[0.98]",
          widths[size],
          className,
        )}
        onOpenAutoFocus={onOpenAutoFocus}
        {...(role ? { role } : {})}
      >
        <header className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-lg leading-snug font-semibold tracking-[-0.015em]">{title}</DialogPrimitive.Title>
            {description && <DialogPrimitive.Description className="mt-1 text-sm text-pretty text-muted-foreground">{description}</DialogPrimitive.Description>}
          </div>
          {!hideClose && (
            <DialogPrimitive.Close aria-label="Close" className="-mt-1 -mr-1.5 grid size-8 shrink-0 place-items-center rounded-lg text-subtle-foreground transition-colors hover:bg-secondary hover:text-foreground pointer-coarse:size-10">
              <X aria-hidden="true" className="size-[1.125rem]" />
            </DialogPrimitive.Close>
          )}
        </header>
        {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>}
        {footer && <footer className="flex flex-col-reverse gap-2 border-t bg-muted/50 px-5 py-3.5 sm:flex-row sm:justify-end sm:rounded-b-2xl sm:px-6">{footer}</footer>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
