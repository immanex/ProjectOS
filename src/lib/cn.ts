import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// text-13 and text-15 are font sizes from our theme. Without this, tailwind-merge reads
// them as colours and drops them when they sit next to a real text colour.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["13", "15"], shadow: ["primary"] } } });

/** Joins class names, with later Tailwind utilities winning over earlier ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
