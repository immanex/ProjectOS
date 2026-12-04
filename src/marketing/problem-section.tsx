import type { ReactNode } from "react";
import { SourceIcon } from "@/ai/source-icon";
import type { SourceKind } from "@/ai/sources";
import { chapterColumns } from "./chapter-columns";

function Place({ kind, children }: { kind: SourceKind; children: ReactNode }) {
  return (
    <span className="whitespace-nowrap text-foreground">
      <SourceIcon className="mr-[0.2em] inline size-[0.82em] align-[-0.07em]" kind={kind} />{children}
    </span>
  );
}

export function ProblemSection() {
  return (
    <section className="container-page py-20 sm:py-28 lg:pt-24 lg:pb-36" id="how-it-works">
      <h2 className="text-[clamp(1.875rem,0.9rem+3.35vw,3.375rem)] leading-[1.2] font-semibold tracking-[-0.042em] text-subtle-foreground *:block max-md:space-y-3 max-md:*:leading-[1.15]">
        <span>The date moved in a <Place kind="whatsapp">WhatsApp chat.</Place></span>{" "}
        <span>The checklist is in <Place kind="notion">Notion.</Place></span>{" "}
        <span>The supplier replied by <Place kind="gmail">email.</Place></span>{" "}
        <span>The reason you waited is in <span className="text-foreground">someone's head.</span></span>
      </h2>
      <div className={`${chapterColumns} mt-12 space-y-5 text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg sm:leading-relaxed lg:mt-16 lg:space-y-0`}>
        <p>Your business information is scattered across conversations, documents, tasks and different applications. Finding out what's going on means asking around.</p>
        <p className="text-foreground">ProjectOS brings it back together. Ask a question and it answers from all of them, with its sources. Ask for something to be done and it prepares the work for you to approve.</p>
      </div>
    </section>
  );
}
