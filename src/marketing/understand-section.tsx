import { useEffect, useRef, useState } from "react";
import { AssistantAnswer, AssistantTurn, AssistantWorking, UserMessage } from "@/ai/messages";
import { cn } from "@/lib/cn";
import { projectColors } from "@/projects/project-colors";
import { ProjectDot } from "@/projects/project-dot";
import { exchanges, project } from "./scenario";
import { SectionHeading } from "./section-heading";

const prefersLessMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function UnderstandSection() {
  const [selected, setSelected] = useState(0);
  const [working, setWorking] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function ask(index: number) {
    if (index === selected) return;
    window.clearTimeout(timer.current);
    setSelected(index);
    if (prefersLessMotion()) return setWorking(false);
    setWorking(true);
    timer.current = window.setTimeout(() => setWorking(false), 800);
  }

  return (
    <section className="relative bg-[radial-gradient(64rem_30rem_at_72%_50%,var(--wash-strong),transparent_72%)]" id="product">
      <div className="container-page py-20 sm:py-28">
        <SectionHeading split title="Understand your business">
          <p>Ask in your own words. ProjectOS finds the connections between your tools, remembers why things were decided and points out what could go wrong.</p>
        </SectionHeading>

        <div className="mt-12 overflow-hidden rounded-2xl border border-border-strong bg-card shadow-lg lg:mt-16 lg:grid lg:grid-cols-[21rem_minmax(0,1fr)]" data-strand-dock="0.5" data-strand-exit="0.09" data-strand-min="1024" data-strand-source="above" data-strand-target="answer" data-strand-to="action">
          <div className="flex flex-col border-b bg-sidebar p-4 sm:p-6 lg:border-r lg:border-b-0">
            <p className="text-13 font-medium text-muted-foreground" id="example-questions">Try a question</p>
            <ul aria-labelledby="example-questions" className="mt-3 space-y-2">
              {exchanges.map(({ question }, index) => (
                <li key={question}>
                  <button
                    aria-pressed={index === selected}
                    className={cn(
                      "w-full rounded-xl border bg-card px-4 py-3 text-left text-15 font-medium text-pretty text-muted-foreground shadow-xs transition-[color,border-color,box-shadow] hover:border-input hover:text-foreground",
                      index === selected && "border-primary text-foreground ring-3 ring-primary/12 hover:border-primary",
                    )}
                    onClick={() => ask(index)}
                    type="button"
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-auto pt-6 text-13 text-pretty text-subtle-foreground max-lg:hidden">Harbour Coffee is an example. Select a number in any answer to see where it came from.</p>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 border-b px-4 py-3 text-13 sm:px-8">
              <ProjectDot color={projectColors[0].value} />
              <span className="font-semibold whitespace-nowrap">{project}</span>
              <span className="truncate text-subtle-foreground">Asking across this project</span>
            </div>
            {/* Every exchange shares one grid cell, so the panel keeps its height as answers change. */}
            <div aria-live="polite" className="grid px-4 py-6 sm:px-8 sm:py-8">
              {exchanges.map((exchange, index) => {
                const shown = index === selected;
                return (
                  <div className={cn("col-start-1 row-start-1 space-y-6", !shown && "invisible")} key={exchange.question}>
                    <UserMessage>{exchange.question}</UserMessage>
                    <div className="grid">
                      {shown && working && <div className="col-start-1 row-start-1"><AssistantWorking /></div>}
                      <AssistantTurn className={cn("col-start-1 row-start-1", shown && (working ? "invisible" : "animate-rise-in"))}>
                        <AssistantAnswer sources={exchange.sources} text={exchange.answer} />
                      </AssistantTurn>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
