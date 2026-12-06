/**
 * The first thing a keyboard user reaches on a page: hidden until focused, it jumps past the navigation.
 * Give the target `id="main"` and `tabIndex={-1}` so focus moves there too, not just the scroll position.
 */
export function SkipLink({ target = "main" }: { target?: string }) {
  return (
    <a
      className="fixed top-2 left-2 z-50 -translate-y-20 rounded-lg bg-foreground px-4 py-2.5 text-sm font-semibold text-background focus:translate-y-0"
      href={`#${target}`}
    >
      Skip to content
    </a>
  );
}
