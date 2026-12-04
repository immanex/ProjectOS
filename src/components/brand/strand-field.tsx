import { useEffect, useId, useRef, useState, type HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Strand = { paths: string[]; from: [number, number]; to: [number, number] };
type Field = { width: number; height: number; strands: Strand[] };

const THREADS = [-1, 0, 1];
/** Gap between threads where a strand sets out, and where it arrives. They close up on the way, as in the logomark. */
const SPREAD_START = 7;
const SPREAD_END = 3;
const DOCK_DEPTH = 24;

/** Layout position, ignoring transforms, so entrance animations cannot skew the drawing. */
function boxWithin(element: HTMLElement, container: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = element; node && node !== container; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, width: element.offsetWidth, height: element.offsetHeight };
}

function sideStrand(y: number, dockX: number, dockY: number, width: number, side: "left" | "right"): Strand {
  const direction = side === "left" ? 1 : -1;
  const startX = side === "left" ? -24 : width + 24;
  const radius = Math.max(24, Math.min(dockY - y - 8, Math.abs(dockX - startX) * 0.62, 260));
  const turnX = dockX - direction * radius;
  const paths = THREADS.map((thread) => {
    const start = thread * SPREAD_START;
    const end = thread * SPREAD_END;
    return `M${startX} ${y + start}H${turnX}A${radius - end} ${radius - start} 0 0 ${side === "left" ? 1 : 0} ${dockX - direction * end} ${y + radius}V${dockY + DOCK_DEPTH}`;
  });
  return { paths, from: [startX, y], to: [dockX, dockY] };
}

function topStrand(x: number, y: number, dockX: number, dockY: number): Strand {
  const reach = (dockY - y) * 0.55;
  const paths = THREADS.map((thread) => {
    const start = x + thread * SPREAD_START * 0.7;
    const end = dockX + thread * SPREAD_END;
    return `M${start} ${y}C${start} ${y + reach} ${end} ${dockY - reach} ${end} ${dockY}V${dockY + DOCK_DEPTH}`;
  });
  return { paths, from: [x, y], to: [dockX, dockY] };
}

function measure(container: HTMLElement): Field | null {
  const target = container.querySelector<HTMLElement>("[data-strand-target]");
  if (!target || container.offsetWidth === 0) return null;
  const dock = boxWithin(target, container);
  const strands = [...container.querySelectorAll<HTMLElement>("[data-strand-source]")]
    .filter((source) => source.offsetWidth > 0)
    .map((source) => {
      const box = boxWithin(source, container);
      const side = source.dataset.strandSource as "left" | "right" | "top";
      // Where the strand meets the target, as a share of the target's width.
      const dockX = dock.x + dock.width * Number(source.dataset.strandDock ?? 0.5);
      return side === "top"
        ? topStrand(box.x + box.width / 2, box.y + box.height - 2, dockX, dock.y)
        : sideStrand(box.y + box.height / 2, dockX, dock.y, container.offsetWidth, side);
    });
  return { width: container.offsetWidth, height: container.offsetHeight, strands };
}

/**
 * Draws strands from elements marked data-strand-source="left|right|top" into the one marked
 * data-strand-target. data-strand-dock (0 to 1) sets where along the target each one arrives.
 * The strands pass behind both, so small shifts in content never leave a visible gap.
 */
export function StrandField({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replace(/\W/g, "");
  const [field, setField] = useState<Field | null>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setField(measure(container)));
    observer.observe(container);
    container.querySelectorAll("[data-strand-source], [data-strand-target]").forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  return (
    <div className={cn("relative isolate", className)} ref={ref} {...props}>
      {field && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-visible" fill="none" height={field.height} width={field.width}>
          <defs>
            {field.strands.map((strand, index) => (
              <linearGradient gradientUnits="userSpaceOnUse" id={`${id}-${index}`} key={index} x1={strand.from[0]} x2={strand.to[0]} y1={strand.from[1]} y2={strand.to[1]}>
                <stop stopColor="var(--strand-from)" stopOpacity=".5" />
                <stop offset=".45" stopColor="var(--strand-from)" />
                <stop offset="1" stopColor="var(--strand-to)" />
              </linearGradient>
            ))}
          </defs>
          {field.strands.map((strand, index) => (
            <g key={index} stroke={`url(#${id}-${index})`} strokeWidth="1.75">
              {strand.paths.map((path, thread) => (
                <path className="animate-strand-draw" d={path} key={thread} pathLength="1" strokeDasharray="1" style={{ animationDelay: `${index * 90 + thread * 70}ms` }} />
              ))}
            </g>
          ))}
        </svg>
      )}
      {children}
    </div>
  );
}
