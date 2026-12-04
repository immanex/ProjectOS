import { useId } from "react";
import { cn } from "@/lib/cn";

const THREADS = [-1.6, -0.8, 0, 0.8, 1.6];
const FLOOR = 46;

/* The logomark's own geometry (see logo.tsx), with each strand opened into five threads and a longer stem. */
const outer = (offset: number) => {
  const r = 9.8 + offset;
  return `M${16.1 - r} ${FLOOR}V13.6a${r} ${r} 0 0 1 ${r} ${-r}h.5a${r} ${r} 0 0 1 0 ${2 * r}h-.8`;
};
const inner = (offset: number) => {
  const r = 4.1 + offset;
  const bowl = 5.05 + offset;
  return `M${16.1 - r} ${FLOOR}V13.6a${r} ${r} 0 0 1 ${r} ${-r}h.5a${bowl} ${bowl} 0 0 1 0 ${2 * bowl}h-.8`;
};

/** The logomark as line art, for large decorative use. Takes the text colour and fades out down the stem. */
export function StrandMark({ className }: { className?: string }) {
  const id = useId().replace(/\W/g, "");
  return (
    <svg aria-hidden="true" className={cn("pointer-events-none", className)} fill="none" stroke={`url(#${id})`} strokeWidth=".2" viewBox={`4 1.8 24.8 ${FLOOR - 1.8}`}>
      <defs>
        <linearGradient gradientUnits="userSpaceOnUse" id={id} x1="0" x2="0" y1="2" y2={FLOOR}>
          <stop stopColor="currentColor" />
          <stop offset=".45" stopColor="currentColor" stopOpacity=".75" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {THREADS.map((offset, index) => (
        <g key={offset}>
          <path className="animate-strand-draw" d={outer(offset)} pathLength="1" strokeDasharray="1" style={{ animationDelay: `${index * 70}ms` }} />
          <path className="animate-strand-draw" d={inner(offset)} pathLength="1" strokeDasharray="1" style={{ animationDelay: `${200 + index * 70}ms` }} />
        </g>
      ))}
    </svg>
  );
}
