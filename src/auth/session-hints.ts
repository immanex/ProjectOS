/* Hints that only decide what to show. Supabase and row-level security decide what anyone can access. */

type UrlParts = { search: string; hash: string };

function linkParams({ search, hash }: UrlParts) {
  return [new URLSearchParams(search), new URLSearchParams(hash.replace(/^#/u, ""))];
}

/** Whether a session could exist: either Supabase has stored one, or this address is completing a sign-in. */
export function mayHaveSession(url: UrlParts) {
  if (linkParams(url).some((params) => params.has("code") || params.has("access_token"))) return true;
  try {
    return Object.keys(window.localStorage).some((key) => /^sb-.+-auth-token/u.test(key));
  } catch {
    return true;
  }
}

/**
 * Reads what an email link did, for when it has not produced a session.
 * "confirmed": the address was verified, but in a different browser from the one that signed up.
 * "expired": the link was too old or had already been used.
 */
export function emailLinkStatus(url: UrlParts): "confirmed" | "expired" | null {
  const params = linkParams(url);
  if (params.some((values) => values.has("error_code") || values.has("error_description"))) return "expired";
  return url.search && params[0].has("code") && !params[0].has("state") ? "confirmed" : null;
}
