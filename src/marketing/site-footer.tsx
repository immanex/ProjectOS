import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/logo";
import { ThemeMenu } from "@/theme/theme-controls";
import { siteSections } from "./site-sections";

const year = new Date().getFullYear();
const link = "rounded-sm text-muted-foreground transition-colors hover:text-foreground";

export function SiteFooter() {
  return (
    <footer className="container-page py-12 text-sm sm:py-14">
      <div className="flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
        <Logo className="text-lg" />
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-7 gap-y-3 font-medium">
            {siteSections.map((section) => <li key={section.id}><a className={link} href={`#${section.id}`}>{section.label}</a></li>)}
            <li><Link className={link} to="/login">Sign in</Link></li>
            <li><Link className={link} to="/signup">Get started</Link></li>
          </ul>
        </nav>
      </div>
      <div className="mt-8 flex items-center justify-between border-t pt-5">
        <p className="text-13 text-subtle-foreground">© {year} ProjectOS</p>
        <ThemeMenu className="-mr-2" />
      </div>
    </footer>
  );
}
