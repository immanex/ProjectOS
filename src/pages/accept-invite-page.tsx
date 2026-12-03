import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";

export default function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get("token");
  const [status, setStatus] = useState<"loading" | "success" | "error">(token ? "loading" : "error");
  const [errorMessage, setErrorMessage] = useState(token ? "" : "Invalid invitation link. No token was provided.");

  useEffect(() => {
    if (!token) return;

    async function acceptInvitation() {
      try {
        const { error } = await getSupabaseClient().rpc("accept_workspace_invitation", {
          p_token: token,
        });

        if (error) {
          setStatus("error");
          if (error.message.includes("INVITATION_NOT_FOUND")) {
            setErrorMessage("This invitation link is invalid or has already been used.");
          } else if (error.message.includes("INVITATION_EXPIRED")) {
            setErrorMessage("This invitation has expired. Please request a new invitation.");
          } else if (error.message.includes("EMAIL_MISMATCH")) {
            setErrorMessage("This invitation was sent to a different email address. Sign in with the invited account.");
          } else {
            setErrorMessage("We couldn't accept this invitation. Please try again or contact the workspace owner.");
          }
          return;
        }

        setStatus("success");
        // Give user a moment to see success state before redirecting
        setTimeout(() => {
          navigate("/", { replace: true });
        }, 800);
      } catch {
        setStatus("error");
        setErrorMessage("An unexpected error occurred. Please try again.");
      }
    }

    void acceptInvitation();
  }, [token, navigate]);

  if (!token) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#030711] p-4">
        <section className="w-full max-w-md rounded-2xl border border-[#743749] bg-[#3d1f2c] p-6 text-center">
          <h1 className="text-2xl font-extrabold text-white">Invalid invitation link</h1>
          <p className="mt-3 text-sm leading-6 text-[#ffd0d8]">{errorMessage}</p>
          <a
            className="mt-5 inline-block rounded-lg bg-[#7868f9] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#8c7bff]"
            href="/"
          >
            Back to dashboard
          </a>
        </section>
      </main>
    );
  }

  if (status === "loading") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#030711] p-4">
        <section className="w-full max-w-md rounded-2xl border border-[#26344a] bg-[#121a29] p-8 text-center">
          <LoaderCircle className="mx-auto animate-spin text-[#8bd8c7]" size={40} />
          <h1 className="mt-4 text-2xl font-extrabold text-white">Joining workspace...</h1>
          <p className="mt-2 text-sm text-[#8c9ab2]">Please wait while we process your invitation.</p>
        </section>
      </main>
    );
  }

  if (status === "error") {
    return (
      <main className="grid min-h-screen place-items-center bg-[#030711] p-4">
        <section className="w-full max-w-md rounded-2xl border border-[#743749] bg-[#3d1f2c] p-6 text-center">
          <h1 className="text-2xl font-extrabold text-white">Invitation failed</h1>
          <p className="mt-3 text-sm leading-6 text-[#ffd0d8]">{errorMessage}</p>
          <a
            className="mt-5 inline-block rounded-lg bg-[#7868f9] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#8c7bff]"
            href="/"
          >
            Back to dashboard
          </a>
        </section>
      </main>
    );
  }

  // Success state (shows briefly before redirect)
  return (
    <main className="grid min-h-screen place-items-center bg-[#030711] p-4">
      <section className="w-full max-w-md rounded-2xl border border-[#26344a] bg-[#121a29] p-8 text-center">
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-[#1f3d36] text-[#8bd8c7]">
          <svg className="size-8" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h1 className="mt-4 text-2xl font-extrabold text-white">Welcome!</h1>
        <p className="mt-2 text-sm text-[#8bd8c7]">You have successfully joined the workspace.</p>
      </section>
    </main>
  );
}
