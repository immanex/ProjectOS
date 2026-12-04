import type { ComponentType } from "react";
import { GmailLogo, GoogleCalendarLogo, NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import { LogoMark } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { chapterColumns, gutterCentre } from "./chapter-columns";
import { SectionHeading } from "./section-heading";

/** List an app here once people can connect it, and say only what it does today. */
const apps: { name: string; logo: ComponentType<{ className?: string }>; detail: string }[] = [
  { name: "Notion", logo: NotionLogo, detail: "Pages and databases you choose. New tasks, once approved." },
  { name: "Gmail", logo: GmailLogo, detail: "The conversations you pick, and nothing else in your inbox." },
  { name: "Google Calendar", logo: GoogleCalendarLogo, detail: "Your schedule, checked live. New events, once approved." },
  { name: "WhatsApp", logo: WhatsAppLogo, detail: "Any chat you export and bring in." },
  { name: "ProjectOS itself", logo: LogoMark, detail: "The messages, tasks and decisions your team records here." },
];

export function ConnectSection() {
  return (
    <section className={cn("container-page py-20 sm:py-28 lg:pb-24", chapterColumns)} id="integrations">
      <SectionHeading className="lg:[&>div]:max-w-[26rem]" title="Connect your tools">
        <p>Bring your existing business applications together without changing how your team works.</p>
        <p>You choose exactly what ProjectOS can use. Everything else stays where it is.</p>
      </SectionHeading>
      <ul className="max-lg:mt-10">
        {apps.map(({ name, logo: Logo, detail }) => (
          <li className="flex items-center gap-5 border-b py-5 first:border-t sm:gap-6 sm:py-6 lg:first:border-t-0 lg:first:pt-2" key={name}>
            <span className="flex" data-strand-dock={gutterCentre} data-strand-min="1024" data-strand-source="row" data-strand-to="answer"><Logo className="size-8 shrink-0 sm:size-9" /></span>
            <div>
              <h3 className="text-lg font-semibold tracking-[-0.02em] sm:text-xl">{name}</h3>
              <p className="mt-0.5 text-15 text-pretty text-muted-foreground sm:text-base">{detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
