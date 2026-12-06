import { Link, NavLink } from "react-router-dom";
import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/cn";
import { ThemeMenu } from "@/theme/theme-controls";
import { siteSections } from "./site-sections";

const year = new Date().getFullYear();
const link = "rounded-sm text-muted-foreground transition-colors hover:text-foreground";
const pageLink = ({ isActive }: { isActive: boolean }) => cn(link, isActive && "text-foreground");

/** The site's footer. On the landing page it also lists that page's sections and the ways in. */
export function SiteFooter({ landing = true }: { landing?: boolean }) {
  return (
    <footer className="container-page py-12 text-sm sm:py-14">
      <div className="flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
        <Logo className="text-lg" />
        {landing && (
          <nav aria-label="Footer">
            <ul className="flex flex-wrap gap-x-7 gap-y-3 font-medium">
              {siteSections.map((section) => <li key={section.id}><a className={link} href={`#${section.id}`}>{section.label}</a></li>)}
              <li><Link className={link} to="/login">Sign in</Link></li>
              <li><Link className={link} to="/signup">Get started</Link></li>
            </ul>
          </nav>
        )}
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-13">
          <p className="text-subtle-foreground">© {year} ProjectOS</p>
          <nav aria-label="Legal">
            <ul className="flex gap-x-5">
              <li><NavLink className={pageLink} to="/privacy">Privacy</NavLink></li>
              <li><NavLink className={pageLink} to="/terms">Terms</NavLink></li>
            </ul>
          </nav>
        </div>
        <ThemeMenu className="-mr-2" />
      </div>
    </footer>
  );
}
