import { Link } from "react-router-dom";
import { StrandMark } from "@/components/brand/strand-mark";
import { buttonVariants } from "@/components/ui/button-variants";

export function ClosingSection() {
  return (
    <section className="relative isolate overflow-hidden bg-brand-gradient text-white">
      <StrandMark className="absolute top-40 right-[-13rem] -z-10 h-[46rem] text-white/35 sm:top-24 sm:right-[-6rem] lg:top-14 lg:right-[5%] lg:text-white/60" />
      <div className="container-page py-24 sm:py-32 lg:py-40">
        <h2 className="max-w-[13em] text-[clamp(2.25rem,1.4rem+3.2vw,4rem)] leading-[1.04] font-semibold tracking-[-0.045em]">Bring clarity to your business with ProjectOS.</h2>
        <Link className={buttonVariants({ size: "lg", variant: "onBrand", className: "mt-9" })} to="/signup">Get started</Link>
      </div>
    </section>
  );
}
