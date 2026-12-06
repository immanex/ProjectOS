import { ArrowUp } from "lucide-react";
import { Link } from "react-router-dom";
import { AssistantAnswer, AssistantTurn, UserMessage } from "@/ai/messages";
import { SourceIcon } from "@/ai/source-icon";
import type { SourceKind } from "@/ai/sources";
import { StrandField } from "@/components/brand/strand-field";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/cn";
import { projectColors } from "@/projects/project-colors";
import { ProjectDot } from "@/projects/project-dot";
import { ProductWindow } from "./product-window";
import { hero, project } from "./scenario";

type Fragment = { kind: SourceKind; name: string; detail: string; side: "left" | "right"; dock: number; place: string };

/** Pieces of one story, sitting in four different places. Each strand docks where the answer will be. */
const fragments: Fragment[] = [
  { kind: "whatsapp", name: "Fit-out crew", detail: "Inspector can't do Tuesday. Thursday at 10?", side: "left", dock: 0.17, place: "top-[20.5rem] left-[2.5%]" },
  { kind: "notion", name: "Opening checklist", detail: "Fit counters only after the inspection", side: "left", dock: 0.08, place: "top-[27.5rem] left-[5%]" },
  { kind: "decision", name: "Team decision", detail: "No public date before sign-off", side: "right", dock: 0.92, place: "top-[27rem] right-[5%]" },
  { kind: "google-calendar", name: "Electrical inspection", detail: "Moved to Thu 11 March, 10:00", side: "right", dock: 0.83, place: "top-[20.5rem] right-[2.5%]" },
];

function SideFragments() {
  return fragments.map((fragment, index) => (
    <div
      className={cn("absolute hidden w-60 animate-rise-in items-start gap-3 rounded-xl border bg-card p-3 text-left shadow-md xl:flex", fragment.place)}
      data-strand-dock={fragment.dock}
      data-strand-source={fragment.side}
      key={fragment.name}
      style={{ animationDelay: `${index * 80}ms` }}
    >
      <SourceIcon className="mt-0.5 size-5" kind={fragment.kind} />
      <div className="min-w-0 text-13 leading-snug">
        <p className="font-semibold">{fragment.name}</p>
        <p className="mt-0.5 text-muted-foreground">{fragment.detail}</p>
      </div>
    </div>
  ));
}

/** Below xl there is no room beside the headline, so the same pieces sit in a row and feed straight down. */
function RowFragments() {
  return (
    <div className="container-page mt-12 grid grid-cols-4 gap-2 sm:gap-3 xl:hidden">
      {fragments.map((fragment, index) => (
        <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-3 text-center text-13 leading-snug shadow-sm lg:flex-row lg:items-start lg:gap-3 lg:text-left" data-strand-dock={0.41 + index * 0.06} data-strand-source="above" key={fragment.name}>
          <SourceIcon className="size-6 sm:size-5 lg:mt-0.5" kind={fragment.kind} />
          <div className="min-w-0 max-sm:hidden">
            <p className="font-semibold">{fragment.name}</p>
            <p className="mt-0.5 text-muted-foreground max-lg:hidden">{fragment.detail}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function HeroConversation() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-3 text-13 sm:px-6">
        <ProjectDot color={projectColors[0].value} />
        <span className="font-semibold whitespace-nowrap">{project}</span>
        <span className="truncate text-subtle-foreground">Asking across this project</span>
      </div>
      <div className="flex-1 space-y-6 px-4 py-6 sm:px-8 sm:py-7">
        <UserMessage>{hero.question}</UserMessage>
        <AssistantTurn><AssistantAnswer sources={hero.sources} text={hero.answer} /></AssistantTurn>
      </div>
      <div className="px-4 pb-4 sm:px-8 sm:pb-6">
        <div className="flex items-center justify-between rounded-xl border border-input bg-card py-2 pr-2 pl-4 text-15 text-subtle-foreground shadow-xs">
          Ask a follow-up
          <span className="grid size-8 place-items-center rounded-lg bg-primary text-white"><ArrowUp className="size-4" /></span>
        </div>
      </div>
    </div>
  );
}

export function Hero() {
  return (
    <section className="relative -mt-16 overflow-hidden sm:-mt-[4.5rem]">
      <div aria-hidden="true" className="absolute inset-0 -z-20 bg-[radial-gradient(58rem_32rem_at_50%_-4rem,var(--wash-strong),transparent_72%),radial-gradient(44rem_34rem_at_0%_34rem,var(--wash-soft),transparent_72%),radial-gradient(44rem_34rem_at_100%_32rem,var(--wash-soft),transparent_72%)]" />
      <StrandField className="mx-auto max-w-[96rem] pt-32 pb-20 sm:pt-38 lg:pb-28">
        <div className="container-page text-center">
          <h1 className="text-[clamp(2.75rem,1.2rem+4.4vw,4.75rem)] leading-none font-semibold tracking-[-0.048em]">
            Your business, <br className="max-sm:hidden" />connected and understood.
          </h1>
          <p className="mx-auto mt-6 max-w-[37rem] text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg sm:leading-relaxed">
            Connect the tools your team already uses. ProjectOS brings your business knowledge together, understands what's happening and helps you turn information into action.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link className={buttonVariants({ size: "lg" })} to="/signup">Get started</Link>
            <a className={buttonVariants({ size: "lg", variant: "outline" })} href="#product">Explore ProjectOS</a>
          </div>
        </div>

        {/* Illustrations. The sentence below says the same thing in words. */}
        <div aria-hidden="true"><SideFragments /><RowFragments /></div>

        <div className="container-page mt-20 sm:mt-24 xl:mt-16 xl:max-w-[66rem]">
          <p className="sr-only">
            Example: asked whether the Riverside site can still open on Saturday 13 March, ProjectOS answers from a WhatsApp chat, a Google Calendar event, a Notion checklist and a recorded team decision, and cites each one.
          </p>
          <div aria-hidden="true" data-strand-target="" {...{ inert: "" }}>
            <ProductWindow active="AI Assistant"><HeroConversation /></ProductWindow>
          </div>
        </div>
      </StrandField>
    </section>
  );
}
