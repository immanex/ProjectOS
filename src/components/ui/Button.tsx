import { forwardRef, type ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "small" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * Visual style variant.
   * - primary: filled accent color (#7868f9), default
   * - secondary: dark fill with muted text (#172137)
   * - ghost: transparent with subtle border
   * - small: compact size (can be combined with other variants via className)
   * - danger: dark red fill (#3d1f2c)
   */
  variant?: ButtonVariant;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: "btn",
  secondary: "btn secondary",
  ghost: "btn ghost",
  small: "btn small",
  danger: "btn danger",
};

/**
 * Button component that maps directly to the prototype's `.btn` class system.
 * Uses CSS classes defined in styles.css that match the prototype exactly.
 */
const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", className = "", children, ...rest }, ref) => {
    const base = variantClasses[variant];
    const combined = className ? `${base} ${className}` : base;

    return (
      <button ref={ref} className={combined} {...rest}>
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";

export { Button };
