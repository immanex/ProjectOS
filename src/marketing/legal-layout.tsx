import { useContext, useEffect, type ReactNode } from "react";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { AuthContext } from "@/auth/auth-context";
import { Logo } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button-variants";
import { SkipLink } from "@/components/ui/skip-link";
import { cn } from "@/lib/cn";
import { legal, type LegalSection } from "./legal";
import { SiteFooter } from "./site-footer";

type LegalLayoutProps = {
  title: string;
  intro: ReactNode;
  sections: LegalSection[];
};

// Links in running text, in the brand colour that keeps its contrast in both themes.
const links = "[&_a]:rounded-sm [&_a]:font-medium [&_a]:text-brand [&_a]:underline [&_a]:decoration-brand/35 [&_a]:underline-offset-4 [&_a:hover]:decoration-brand";

// Paragraphs, lists and links inside a section, at a comfortable reading width.
const body = cn(
  "mt-3 space-y-3 text-[0.9375rem] leading-7 text-pretty sm:text-base sm:leading-7",
  "[&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_li]:pl-1 [&_li]:marker:text-subtle-foreground",
  "[&_h3]:pt-3 [&_h3]:text-base [&_h3]:font-semibold [&_strong]:font-semibold",
  links,
);

/** A legal page: a plain header, the text with its contents, and the site footer. Readable whether or not someone is signed in. */
export function LegalLayout({ title, intro, sections }: LegalLayoutProps) {
  // Read without requiring sign-in, so the page also works for visitors and on its own in tests.
  const auth = useContext(AuthContext);
  const signedIn = Boolean(auth?.user);
  const navigationType = useNavigationType();
  const { hash } = useLocation();

  useEffect(() => {
    const previous = document.title;
    document.title = `${title} · ProjectOS`;
    return () => { document.title = previous; };
  }, [title]);

  // A link to one part, such as /privacy#google-user-data, opens at that part. Other links open at the top.
  useEffect(() => {
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView();
    else if (navigationType !== "POP") window.scrollTo({ top: 0, behavior: "instant" });
  }, [hash, navigationType, title]);

  return (
    <>
      <SkipLink />
      <header className="border-b">
        <div className="container-page flex h-16 items-center gap-4 sm:h-[4.5rem]">
          <Link aria-label="ProjectOS home" className="flex rounded-md" to="/"><Logo /></Link>
          <div className="ml-auto flex items-center gap-1.5">
            {auth?.loading ? null : signedIn ? (
              <Link className={buttonVariants({ variant: "outline" })} to="/">Open ProjectOS</Link>
            ) : (
              <>
                <Link className={cn(buttonVariants({ variant: "ghost" }), "hidden sm:inline-flex")} to="/login">Sign in</Link>
                <Link className={buttonVariants()} to="/signup">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="outline-none" id="main" tabIndex={-1}>
        <article className="container-page py-12 sm:py-20">
          <div className="mx-auto max-w-[42rem]">
            <h1 className="text-[clamp(2.125rem,1.6rem+2vw,3rem)] leading-[1.06] font-semibold tracking-[-0.035em] text-balance">{title}</h1>
            <p className="mt-4 text-sm text-muted-foreground">Last updated <time dateTime={legal.updatedIso}>{legal.updated}</time></p>
            <div className={cn("mt-8 text-lg leading-relaxed text-pretty", links)}>{intro}</div>

            <nav aria-label="Contents" className="mt-10 rounded-2xl border bg-card p-5 sm:p-6">
              <p className="text-sm font-semibold">Contents</p>
              {/* Proportional figures, so "1." doesn't read as "1 ." */}
              <ol className="mt-3 grid list-decimal gap-x-10 gap-y-2 pl-6 text-[0.9375rem] marker:text-subtle-foreground marker:normal-nums sm:grid-cols-2">
                {sections.map((section) => (
                  <li className="pl-1" key={section.id}>
                    <a className="rounded-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline" href={`#${section.id}`}>{section.title}</a>
                  </li>
                ))}
              </ol>
            </nav>

            {sections.map((section, index) => (
              <section className="mt-12" key={section.id}>
                <h2 className="text-xl leading-snug font-semibold tracking-[-0.02em] text-balance" id={section.id}>
                  <span className="mr-1 text-subtle-foreground">{index + 1}.</span> {section.title}
                </h2>
                <div className={body}>{section.body}</div>
              </section>
            ))}
          </div>
        </article>
      </main>
      <SiteFooter landing={false} />
    </>
  );
}
