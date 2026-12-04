import { useEffect, useId, useRef, useState, type HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Box = { x: number; y: number; width: number; height: number };
/** Where a strand arrives. "end" is how far down it runs: behind an opaque panel, or just short of a small mark. */
type Dock = { x: number; y: number; end: number };
type Strand = { paths: string[]; from: [number, number]; to: [number, number] };
/** One entry per source, in document order. A source that is hidden at this size has no strand. */
type Field = { width: number; height: number; strands: (Strand | null)[] };

const THREADS = [-1, 0, 1];
/** Gap between threads where a strand sets out, and where it arrives. They close up on the way, as in the logomark. */
const SPREAD_START = 7;
const SPREAD_END = 3;
const DOCK_DEPTH = 24;
/** Distance between neighbouring strands that run side by side. */
const LANE = 15;

/** Layout position, ignoring transforms, so entrance animations cannot skew the drawing. */
function boxWithin(element: HTMLElement, container: HTMLElement): Box {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = element; node && node !== container; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y, width: element.offsetWidth, height: element.offsetHeight };
}

/** From the edge of the field, behind the source, then one turn down into the target. */
function fromSide(y: number, dock: Dock, width: number, side: "left" | "right"): Strand {
  const direction = side === "left" ? 1 : -1;
  const startX = side === "left" ? -24 : width + 24;
  const radius = Math.max(24, Math.min(dock.y - y - 8, Math.abs(dock.x - startX) * 0.62, 260));
  const turnX = dock.x - direction * radius;
  const paths = THREADS.map((thread) => {
    const start = thread * SPREAD_START;
    const end = thread * SPREAD_END;
    return `M${startX} ${y + start}H${turnX}A${radius - end} ${radius - start} 0 0 ${side === "left" ? 1 : 0} ${dock.x - direction * end} ${y + radius}V${dock.end}`;
  });
  return { paths, from: [startX, y], to: [dock.x, dock.y] };
}

/** Straight down from under the source, easing across to the target. */
function fromAbove(x: number, y: number, dock: Dock): Strand {
  const arrive = Math.min(dock.y, dock.end);
  const reach = (arrive - y) * 0.55;
  const paths = THREADS.map((thread) => {
    const start = x + thread * SPREAD_START * 0.7;
    const end = dock.x + thread * SPREAD_END;
    return `M${start} ${y}C${start} ${y + reach} ${end} ${arrive - reach} ${end} ${arrive}V${dock.end}`;
  });
  return { paths, from: [x, y], to: [dock.x, arrive] };
}

/** Out of the left of a row and down its own lane. Upper rows take outer lanes, so strands never cross. */
function fromRow(source: Box, dock: Dock): Strand {
  const startX = source.x - 12;
  const y = source.y + source.height / 2;
  const radius = Math.max(8, startX - dock.x);
  const paths = THREADS.map((thread) => {
    const start = thread * SPREAD_START * 0.7;
    const end = thread * SPREAD_END;
    return `M${startX} ${y + start}A${radius - end} ${radius - start} 0 0 0 ${dock.x + end} ${y + radius}V${dock.end}`;
  });
  return { paths, from: [startX, y], to: [dock.x, dock.y] };
}

function measure(container: HTMLElement, sources: HTMLElement[]): Field | null {
  if (container.offsetWidth === 0) return null;
  const targets = new Map([...container.querySelectorAll<HTMLElement>("[data-strand-target]")]
    .map((element) => [element.dataset.strandTarget ?? "", { box: boxWithin(element, container), depth: Number(element.dataset.strandDepth ?? DOCK_DEPTH) }]));
  const rows = sources.filter((source) => source.dataset.strandSource === "row");
  const strands = sources.map((source) => {
    const target = targets.get(source.dataset.strandTo ?? "");
    if (!target || source.offsetWidth === 0 || container.offsetWidth < Number(source.dataset.strandMin ?? 0)) return null;
    const box = boxWithin(source, container);
    const dock = {
      x: target.box.x + target.box.width * Number(source.dataset.strandDock ?? 0.5),
      y: target.box.y,
      end: target.box.y + target.depth,
    };
    switch (source.dataset.strandSource) {
      case "left":
      case "right":
        return fromSide(box.y + box.height / 2, dock, container.offsetWidth, source.dataset.strandSource);
      case "row":
        return fromRow(box, { ...dock, x: dock.x + (rows.indexOf(source) - (rows.length - 1) / 2) * LANE });
      default:
        return fromAbove(box.x + box.width * Number(source.dataset.strandExit ?? 0.5), box.y + box.height - 2, dock);
    }
  });
  return { width: container.offsetWidth, height: container.offsetHeight, strands };
}

/**
 * Draws strands between elements, following wherever layout puts them.
 *
 * Source: data-strand-source="left | right | above | row", data-strand-to (the target's name, if there is
 * more than one), data-strand-dock (0 to 1, where along the target it arrives), data-strand-min (the narrowest
 * field it belongs in) and, for "above", data-strand-exit (0 to 1, where along the source it leaves).
 * Target: data-strand-target, with a name if there is more than one, and data-strand-depth (pixels past its
 * top edge) when it is not an opaque panel that can hide a strand's end.
 *
 * Strands pass behind both ends, so small shifts in content never leave a visible gap.
 * Each one draws itself when its source first comes into view.
 */
export function StrandField({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replace(/\W/g, "");
  const [field, setField] = useState<Field | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    const container = ref.current;
    if (!container || typeof ResizeObserver === "undefined" || typeof IntersectionObserver === "undefined") return;
    const sources = [...container.querySelectorAll<HTMLElement>("[data-strand-source]")];
    const targets = [...container.querySelectorAll<HTMLElement>("[data-strand-target]")];

    const resize = new ResizeObserver(() => setField(measure(container, sources)));
    [container, ...sources, ...targets].forEach((element) => resize.observe(element));

    const view = new IntersectionObserver((entries) => {
      const arrived = entries.filter((entry) => entry.isIntersecting).map((entry) => sources.indexOf(entry.target as HTMLElement));
      if (arrived.length === 0) return;
      entries.forEach((entry) => { if (entry.isIntersecting) view.unobserve(entry.target); });
      setSeen((current) => new Set([...current, ...arrived]));
    }, { rootMargin: "0px 0px -12% 0px" });
    sources.forEach((source) => view.observe(source));

    return () => { resize.disconnect(); view.disconnect(); };
  }, []);

  return (
    <div className={cn("relative isolate", className)} ref={ref} {...props}>
      {field && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-visible" fill="none" height={field.height} width={field.width}>
          {field.strands.map((strand, index) => strand && seen.has(index) && (
            <g key={index} stroke={`url(#${id}-${index})`} strokeWidth="1.75">
              <defs>
                <linearGradient gradientUnits="userSpaceOnUse" id={`${id}-${index}`} x1={strand.from[0]} x2={strand.to[0]} y1={strand.from[1]} y2={strand.to[1]}>
                  <stop stopColor="var(--strand-from)" stopOpacity=".5" />
                  <stop offset=".45" stopColor="var(--strand-from)" />
                  <stop offset="1" stopColor="var(--strand-to)" />
                </linearGradient>
              </defs>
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
