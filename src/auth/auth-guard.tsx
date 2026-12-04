import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { PageLoading } from "@/components/ui/states";
import { internalPath } from "./return-path";
import { emailLinkStatus, mayHaveSession } from "./session-hints";

type AuthGuardProps = {
  /** What signed-out visitors see at "/". Every other address sends them to sign in. */
  landing: ReactNode;
};

export function AuthGuard({ landing }: AuthGuardProps) {
  const { session, loading } = useAuth();
  const location = useLocation();
  const atRoot = location.pathname === "/";

  if (loading) {
    // First-time visitors should not wait behind a session check that cannot succeed.
    if (atRoot && !mayHaveSession(location)) return landing;
    return <PageLoading>Checking your session</PageLoading>;
  }

  if (!session) {
    // Confirmation emails can return to "/". If that did not sign the person in, the sign-in page says why.
    const linkStatus = emailLinkStatus(location);
    if (atRoot && !linkStatus) return landing;
    // Keep the query string: an invitation link is useless without its token.
    const from = atRoot ? undefined : internalPath(location.pathname + location.search);
    return <Navigate to="/login" replace state={{ from, linkStatus }} />;
  }

  return <Outlet />;
}
