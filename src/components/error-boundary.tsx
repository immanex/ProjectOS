import { Component, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { CenteredPage } from "@/components/brand/centered-page";
import { Button } from "@/components/ui/button";

type ErrorBoundaryProps = {
  children: ReactNode;
  /** "page" fills the window; "section" keeps the navigation around it usable. */
  scope: "page" | "section";
  /** When this changes, the error clears. Pass the address, so moving to another page recovers. */
  resetKey?: string;
};

/** Pages are downloaded when first opened. After a release, an already-open tab can ask for files that are gone. */
const isStaleDownload = (error: Error) => /dynamically imported module|importing a module script|preload css/iu.test(error.message);

export class ErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = isStaleDownload(error);
    const title = stale ? "This page needs a reload" : "Something went wrong on this page";
    const detail = stale
      ? "ProjectOS may have been updated since you opened it, or your connection dropped."
      : "Reload to try again. Anything you already saved is safe.";
    const reload = <Button onClick={() => window.location.reload()}><RotateCw aria-hidden="true" />Reload</Button>;

    if (this.props.scope === "page") return <CenteredPage actions={reload} live="alert" title={title}>{detail}</CenteredPage>;
    return (
      <div className="flex flex-col items-center px-6 py-24 text-center" role="alert">
        <h1 className="text-xl font-semibold tracking-[-0.02em]">{title}</h1>
        <p className="mt-2 mb-6 text-sm text-muted-foreground">{detail}</p>
        {reload}
      </div>
    );
  }
}
