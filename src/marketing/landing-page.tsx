import { StrandField } from "@/components/brand/strand-field";
import { SkipLink } from "@/components/ui/skip-link";
import { ActSection } from "./act-section";
import { ClosingSection } from "./closing-section";
import { ConnectSection } from "./connect-section";
import { Hero } from "./hero";
import { ProblemSection } from "./problem-section";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { TrustSection } from "./trust-section";
import { UnderstandSection } from "./understand-section";

export default function LandingPage() {
  return (
    <>
      <SkipLink />
      <SiteHeader />
      <main className="outline-none" id="main" tabIndex={-1}>
        <Hero />
        <ProblemSection />
        {/* One field, so a strand can run from each tool to the answer, and from the answer to the action. */}
        <StrandField>
          <ConnectSection />
          <UnderstandSection />
          <ActSection />
        </StrandField>
        <TrustSection />
        <ClosingSection />
      </main>
      <SiteFooter />
    </>
  );
}
