import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/auth-context";
import { PageLoading } from "@/components/ui/states";
import { returnPath } from "./return-path";
import { mayHaveSession } from "./session-hints";

/** Signing in and signing up, for people who have not yet. Anyone already signed in goes on to their work. */
export function SignedOutRoute({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (session) return <Navigate replace to={returnPath(location.state)} />;
  if (loading && mayHaveSession(location)) return <PageLoading>Checking your session</PageLoading>;
  return children;
}
