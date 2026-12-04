/** Keeps a path inside this app. Browsers read "//example.com" and "/\example.com" as another site. */
export function internalPath(path: string) {
  return `/${path.replace(/^[/\\]+/u, "")}`;
}

/** Where to go after signing in, as remembered by AuthGuard. */
export function returnPath(state: unknown) {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === "string" ? internalPath(from) : "/";
}

export const isInvitation = (path: string) => path.startsWith("/accept-invite");
