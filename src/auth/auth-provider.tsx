import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { AuthContext } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useAppStore } from "@/state/app-store";

function initializeAuth() {
  try {
    return { client: getSupabaseClient(), configurationMissing: false };
  } catch {
    return { client: null, configurationMissing: true };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [{ client, configurationMissing }] = useState(initializeAuth);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const lastUserId = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!client) return;

    const clearUserData = () => {
      queryClient.clear();
      useAppStore.getState().clearSession();
    };

    const { data } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!alive) return;
      const nextUserId = nextSession?.user.id ?? null;
      if (
        event === "SIGNED_OUT"
        || (event === "INITIAL_SESSION" && !nextUserId)
        || (lastUserId.current && lastUserId.current !== nextUserId)
      ) {
        window.setTimeout(clearUserData, 0);
      }
      lastUserId.current = nextUserId;
      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [client, queryClient]);

  const signOut = useCallback(async () => {
    try {
      if (client) {
        const { error } = await client.auth.signOut();
        if (error) await client.auth.signOut({ scope: "local" });
      }
    } catch {
      if (client) await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    } finally {
      queryClient.clear();
      useAppStore.getState().clearSession();
      lastUserId.current = null;
      setSession(null);
    }
  }, [client, queryClient]);

  return (
    <AuthContext.Provider
      value={{
        client,
        session,
        user: session?.user ?? null,
        loading,
        configurationMissing,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
