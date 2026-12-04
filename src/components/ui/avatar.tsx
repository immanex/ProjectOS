import { cn } from "@/lib/cn";

const tints = [
  "bg-tint-violet text-tint-violet-ink",
  "bg-tint-green text-tint-green-ink",
  "bg-tint-amber text-tint-amber-ink",
  "bg-tint-rose text-tint-rose-ink",
  "bg-tint-blue text-tint-blue-ink",
];

function initials(name: string) {
  const words = name.replace(/@.*$/u, "").split(/[\s._-]+/u).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0] ?? "?"];
  return letters.map((word) => Array.from(word)[0]).join("").toUpperCase();
}

function tintFor(value: string) {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return tints[hash % tints.length];
}

const sizes = { xs: "size-5 text-[0.5625rem]", sm: "size-7 text-[0.6875rem]", md: "size-8 text-xs", lg: "size-10 text-sm" };

type AvatarProps = { name: string; size?: keyof typeof sizes; className?: string };

/** Always shown beside the person's name, so it is hidden from screen readers. */
export function Avatar({ name, size = "md", className }: AvatarProps) {
  return (
    <span aria-hidden="true" className={cn("inline-grid shrink-0 place-items-center rounded-full leading-none font-bold tracking-[-0.01em] select-none", sizes[size], tintFor(name), className)}>
      {initials(name)}
    </span>
  );
}
