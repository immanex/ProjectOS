import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/cn";
import { siteSections } from "./site-sections";

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onResize = () => { if (window.innerWidth >= 1024) setOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  return (
    <header className={cn("sticky top-0 z-40 border-b border-transparent transition-[background-color,border-color] duration-200", (scrolled || open) && "border-border bg-background/85 backdrop-blur-xl")}>
      <div className="container-page flex h-16 items-center gap-8 sm:h-[4.5rem]">
        <Link aria-label="ProjectOS home" className="flex rounded-md" onClick={() => window.scrollTo({ top: 0 })} to="/"><Logo /></Link>
        <nav aria-label="Main" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {siteSections.map((section) => (
              <li key={section.id}><a className="rounded-lg px-3 py-2 text-[0.9375rem] font-medium text-muted-foreground transition-colors hover:text-foreground" href={`#${section.id}`}>{section.label}</a></li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto hidden items-center gap-1.5 sm:flex">
          <Link className={buttonVariants({ variant: "ghost" })} to="/login">Sign in</Link>
          <Link className={buttonVariants()} to="/signup">Get started</Link>
        </div>
        <button
          aria-controls="site-menu"
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
          className="-mr-2 ml-auto grid size-11 place-items-center rounded-lg text-foreground sm:ml-0 lg:hidden"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
        </button>
      </div>
      {open && (
        <div className="absolute inset-x-0 top-full border-b bg-background pb-6 shadow-md lg:hidden" id="site-menu">
          <nav aria-label="Main" className="container-page">
            <ul className="divide-y">
              {siteSections.map((section) => (
                <li key={section.id}><a className="block py-3.5 text-lg font-medium" href={`#${section.id}`} onClick={() => setOpen(false)}>{section.label}</a></li>
              ))}
            </ul>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:hidden">
              <Link className={buttonVariants({ size: "lg", variant: "outline" })} to="/login">Sign in</Link>
              <Link className={buttonVariants({ size: "lg" })} to="/signup">Get started</Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
