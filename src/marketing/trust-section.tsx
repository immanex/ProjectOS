import { AssistantAnswer, AssistantTurn, UserMessage } from "@/ai/messages";
import { Avatar } from "@/components/ui/avatar";
import { accessExample } from "./scenario";
import { SectionHeading } from "./section-heading";

const promises = [
  { title: "Answers follow access", detail: "People only get answers from what they're allowed to open." },
  { title: "Private until shared", detail: "A connected page, email or chat stays with the person who added it until they choose who can use it." },
  { title: "Approval before action", detail: "The assistant never creates anything in another app until you've seen it and said yes." },
];

export function TrustSection() {
  return (
    <section className="border-t bg-muted/70" id="security">
      <div className="container-page py-20 sm:py-28">
        <SectionHeading split title={<>Built for teams. <br />Designed for trust.</>}>
          <p>Two people ask the same question. Each gets an answer drawn only from what they can already open.</p>
        </SectionHeading>

        <div className="mt-12 grid overflow-hidden rounded-2xl border border-border-strong bg-card shadow-md lg:mt-16 lg:grid-cols-2">
          {[accessExample.allowed, accessExample.refused].map((example, index) => (
            <div className={index === 0 ? "border-b lg:border-r lg:border-b-0" : undefined} key={example.person}>
              <div className="flex items-center gap-3 border-b px-4 py-3.5 sm:px-8">
                <Avatar name={example.person} size="lg" />
                <div className="min-w-0 text-sm">
                  <h3 className="font-semibold">{example.person} <span className="font-normal text-muted-foreground">{example.role}</span></h3>
                  <p className="text-13 text-muted-foreground">{example.access}</p>
                </div>
              </div>
              <div className="space-y-6 px-4 py-6 sm:px-8 sm:py-8">
                <UserMessage>{accessExample.question}</UserMessage>
                <AssistantTurn><AssistantAnswer sources={example.sources} text={example.answer} /></AssistantTurn>
              </div>
            </div>
          ))}
        </div>

        <dl className="mt-14 grid gap-x-12 gap-y-8 sm:grid-cols-3">
          {promises.map(({ title, detail }) => (
            <div key={title}>
              <dt className="text-base font-semibold tracking-[-0.01em]">{title}</dt>
              <dd className="mt-1.5 text-15 text-pretty text-muted-foreground">{detail}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
