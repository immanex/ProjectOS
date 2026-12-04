import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Slot } from "@radix-ui/react-slot";
import type { VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";
import { buttonVariants } from "./button-variants";
import { Spinner } from "./spinner";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & {
  /** Render the single child (for example a router Link) with button styling. */
  asChild?: boolean;
  /** Shows a spinner and blocks presses. Keep the label the same so screen readers do not lose it. */
  loading?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { asChild = false, children, className, disabled, loading = false, size, type = "button", variant, ...props },
  ref,
) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot className={classes} ref={ref} {...props}>{children}</Slot>;
  return (
    <button aria-busy={loading || undefined} className={classes} disabled={disabled || loading} ref={ref} type={type} {...props}>
      {loading && <Spinner className="size-4" />}
      {children}
    </button>
  );
});
