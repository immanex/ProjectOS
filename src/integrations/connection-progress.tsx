import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { CenteredPage } from "@/components/brand/centered-page";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const tile = "grid size-14 shrink-0 place-items-center rounded-xl border bg-card shadow-sm";

function Threads({ failed }: { failed: boolean }) {
  return (
    <span className="relative flex w-16 flex-col gap-1">
      {[0, 1, 2].map((thread) => (
        <span
          className={cn("h-0.5 rounded-full", failed ? "bg-border-strong" : "animate-skeleton bg-primary")}
          key={thread}
          style={{ animationDelay: `${thread * 180}ms` }}
        />
      ))}
      {failed && <span className="absolute top-1/2 left-1/2 grid size-6 -translate-1/2 place-items-center rounded-full bg-danger-soft text-danger ring-4 ring-background"><X aria-hidden="true" className="size-3.5" /></span>}
    </span>
  );
}

type ConnectionProgressProps = { app: string; logo: ReactNode; failed: boolean; message: string };

/** Where an app sends people back to after they approve, or decline, the connection. */
export function ConnectionProgress({ app, logo, failed, message }: ConnectionProgressProps) {
  const navigate = useNavigate();
  return (
    <CenteredPage
      actions={failed && <Button onClick={() => navigate("/integrations", { replace: true })}>Back to Integrations</Button>}
      live={failed ? "alert" : "status"}
      title={failed ? `${app} isn't connected yet` : `Connecting ${app}`}
      visual={
        <span aria-hidden="true" className="flex items-center gap-3">
          <span className={tile}><LogoMark className="h-7" /></span>
          <Threads failed={failed} />
          <span className={tile}>{logo}</span>
        </span>
      }
    >
      {message}
    </CenteredPage>
  );
}
