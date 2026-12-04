import { Hero } from "./hero";
import { SiteHeader } from "./site-header";

export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Hero />
      </main>
    </>
  );
}
