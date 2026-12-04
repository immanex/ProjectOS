import type { ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;

type SheetContentProps = {
  /** Always needed for screen readers. Hide it when the content starts with its own heading. */
  title: string;
  hideTitle?: boolean;
  children: ReactNode;
  side?: "left" | "right";
  className?: string;
};

/** A panel that slides in from the edge, for things that have their own column on larger screens. */
export function SheetContent({ title, hideTitle = false, children, side = "left", className }: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:animate-in data-[state=open]:fade-in" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 z-50 flex w-[min(20rem,calc(100vw-3rem))] flex-col bg-sidebar text-foreground shadow-lg outline-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in",
          side === "left" ? "left-0 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left" : "right-0 border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          className,
        )}
      >
        <DialogPrimitive.Title className={hideTitle ? "sr-only" : "flex h-14 shrink-0 items-center px-4 text-15 font-semibold"}>{title}</DialogPrimitive.Title>
        {children}
        {/* Last in the DOM, so focus starts on the content. */}
        <DialogPrimitive.Close aria-label="Close" className="absolute top-2 right-2 grid size-10 place-items-center rounded-lg text-subtle-foreground hover:bg-secondary hover:text-foreground">
          <X aria-hidden="true" className="size-5" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
