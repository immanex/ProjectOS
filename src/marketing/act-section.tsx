import { useEffect, useRef, useState } from "react";
import { ActionCard, type ActionStage } from "@/ai/action-card";
import { AssistantTurn, UserMessage } from "@/ai/messages";
import { GoogleCalendarLogo } from "@/components/brand/app-logos";
import { Button } from "@/components/ui/button";
import { actionRequest } from "./scenario";
import { SectionHeading } from "./section-heading";

type ExampleStage = Extract<ActionStage, "review" | "working" | "done">;

const status: Record<ExampleStage, string> = {
  review: "Waiting for your approval",
  working: "Creating the event",
  done: "Created. Google Calendar confirmed it.",
};

export function ActSection() {
  const [stage, setStage] = useState<ExampleStage>("review");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function approve() {
    setStage("working");
    timer.current = window.setTimeout(() => setStage("done"), 1_100);
  }

  return (
    <section>
      <div className="container-page grid items-center gap-12 py-20 sm:py-28 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-28">
        <SectionHeading className="lg:order-last" title="Turn knowledge into action">
          <p>When something needs doing, ask for it. ProjectOS prepares the task or the meeting in the app your team already uses and shows you exactly what it will do.</p>
          <p>Once you approve, it does the work and confirms the app saved it.</p>
        </SectionHeading>
        <div className="space-y-6">
          <UserMessage>{actionRequest}</UserMessage>
          <AssistantTurn markProps={{ "data-strand-target": "action", "data-strand-depth": "-7" }}>
            <p className="mb-4 text-15 leading-[1.65]">Friday at 8 is free in the Riverside calendar. Here's the event:</p>
            <ActionCard
              action="New event in Google Calendar"
              facts={[
                { label: "When", value: "Friday 12 March, 08:00 to 08:30" },
                { label: "Calendar", value: "Riverside" },
                { label: "Invites", value: "Kofi Mensah" },
              ]}
              footer={stage === "done"
                ? <Button onClick={() => setStage("review")} size="sm" variant="outline">Show that again</Button>
                : <Button loading={stage === "working"} onClick={approve}>Approve and create</Button>}
              logo={<GoogleCalendarLogo />}
              stage={stage}
              status={status[stage]}
              title="Site meeting with Kofi"
            />
          </AssistantTurn>
        </div>
      </div>
    </section>
  );
}
