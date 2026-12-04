import { cva } from "class-variance-authority";

/** Use directly on links that should look like buttons: `<Link className={buttonVariants({ variant: "outline" })}>` */
export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap select-none transition-[background-color,border-color,color,box-shadow,filter] duration-150 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary bg-primary-gradient text-primary-foreground shadow-primary hover:brightness-110 active:brightness-95",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary-hover",
        outline: "border border-border-strong bg-card text-foreground shadow-xs hover:border-input hover:bg-muted",
        ghost: "text-muted-foreground hover:bg-secondary hover:text-foreground",
        danger: "bg-danger-solid text-white shadow-xs hover:bg-danger-solid-hover",
        "danger-quiet": "text-danger hover:bg-danger-soft",
        link: "h-auto rounded-sm px-0 text-brand underline-offset-4 hover:underline",
        onBrand: "bg-white text-brand-700 shadow-sm hover:bg-brand-50",
      },
      size: {
        sm: "h-8 px-3 text-13 [&_svg:not([class*='size-'])]:size-4",
        md: "h-9 px-3.5 text-sm pointer-coarse:h-10 [&_svg:not([class*='size-'])]:size-4",
        lg: "h-11 px-5 text-15 [&_svg:not([class*='size-'])]:size-[1.125rem]",
        "icon-sm": "size-8 [&_svg:not([class*='size-'])]:size-4",
        icon: "size-9 pointer-coarse:size-10 [&_svg:not([class*='size-'])]:size-[1.125rem]",
      },
    },
    compoundVariants: [{ variant: "link", className: "h-auto px-0 pointer-coarse:h-auto" }],
    defaultVariants: { variant: "primary", size: "md" },
  },
);
