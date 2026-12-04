import { useId, type SVGProps } from "react";
import { cn } from "@/lib/cn";

/** Two strands that start apart and meet as they turn into a P. Both are plain arcs, so they stay crisp at any size. */
const OUTER_STRAND = "M6.3 29V13.6a9.8 9.8 0 0 1 9.8-9.8h.5a9.8 9.8 0 0 1 0 19.6h-.8";
const INNER_STRAND = "M12 29V13.6a4.1 4.1 0 0 1 4.1-4.1h.5a5.05 5.05 0 0 1 0 10.1h-.8";

type LogoMarkProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  /** "brand" follows the theme; "onBrand" is for use on the purple gradient; "mono" takes the text colour. */
  tone?: "brand" | "onBrand" | "mono";
};

export function LogoMark({ tone = "brand", className, ...props }: LogoMarkProps) {
  const id = useId().replace(/\W/g, "");
  const outer = `${id}-outer`;
  const inner = `${id}-inner`;
  const strokes = {
    brand: [`url(#${outer})`, `url(#${inner})`],
    onBrand: ["#fff", "#d9c4ff"],
    mono: ["currentColor", "currentColor"],
  }[tone];

  return (
    <svg aria-hidden="true" className={cn("h-6 w-auto shrink-0", className)} fill="none" strokeWidth="3.8" viewBox="4.4 1.9 23.9 27.1" {...props}>
      {tone === "brand" && (
        <defs>
          <linearGradient gradientUnits="userSpaceOnUse" id={outer} x1="5" x2="26" y1="29" y2="5">
            <stop className="[stop-color:#4519b8] dark:[stop-color:#7c4dff]" />
            <stop className="[stop-color:#6a31e6] dark:[stop-color:#9468ff]" offset=".55" />
            <stop className="[stop-color:#8c45fa] dark:[stop-color:#a97dff]" offset="1" />
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={inner} x1="10" x2="20" y1="29" y2="9">
            <stop className="[stop-color:#8e55ff] dark:[stop-color:#cdb2ff]" />
            <stop className="[stop-color:#c29bff] dark:[stop-color:#f0e6ff]" offset="1" />
          </linearGradient>
        </defs>
      )}
      <path d={OUTER_STRAND} stroke={strokes[0]} />
      <path d={INNER_STRAND} stroke={strokes[1]} />
    </svg>
  );
}

type LogoProps = { className?: string; markClassName?: string; tone?: LogoMarkProps["tone"] };

/** The lockup. Size it with a text-* class; the mark scales with the type. */
export function Logo({ className, markClassName, tone = "brand" }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-[0.36em] text-xl leading-none font-[660] tracking-[-0.035em] text-foreground", tone === "onBrand" && "text-white", className)}>
      <LogoMark className={cn("h-[1.16em]", markClassName)} tone={tone} />
      ProjectOS
    </span>
  );
}
