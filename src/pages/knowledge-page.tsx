import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, BookOpenText, Lock, UsersRound, X } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { GmailLogo, NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import { AssistantIcon } from "@/components/brand/assistant-icon";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { List, Section } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/input";
import { MetaList } from "@/components/ui/meta-list";
import { Notice } from "@/components/ui/notice";
import { Page, PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, SkeletonList } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { TimeAgo } from "@/components/ui/time-ago";
import { useKnowledgeLibrary, useKnowledgeSearch, type KnowledgeChat, type KnowledgeResult, type KnowledgeSource } from "@/knowledge/knowledge-data";
import { describeAccess, excerptAround, highlight, readStates, searchTerms, type Access } from "@/knowledge/knowledge-model";
import { count } from "@/lib/format";
import { useWorkspace } from "@/workspaces/workspace-context";

type Kind = "all" | "notion" | "gmail" | "whatsapp";
const appNames = { notion: "Notion", gmail: "Gmail", whatsapp: "WhatsApp" } as const;

function AppLogo({ app }: { app: keyof typeof appNames }) {
  const Logo = app === "notion" ? NotionLogo : app === "gmail" ? GmailLogo : WhatsAppLogo;
  return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg border bg-card"><Logo className="size-4.5" /></span>;
}

export default function KnowledgePage() {
  const { user } = useAuth();
  const { workspace, workspaceId, role, projects } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const submitted = (searchParams.get("q") ?? "").trim();
  // The box follows the address, so going back to an earlier search shows its words again.
  const [draft, setDraft] = useState(submitted);
  const [shown, setShown] = useState(submitted);
  if (shown !== submitted) {
    setShown(submitted);
    setDraft(submitted);
  }

  const canManageShared = role === "owner" || role === "admin";
  const library = useKnowledgeLibrary(workspaceId, user?.id ?? null, canManageShared);
  const access = (value: Access) => describeAccess(value, workspace?.name ?? "this workspace", (id) => projects.find((project) => project.id === id)?.name ?? null);

  return (
    <Page>
      <PageHeader
        actions={<Link className={buttonVariants({ variant: "outline" })} to="/assistant"><AssistantIcon />Ask the assistant</Link>}
        description="The pages, emails and chats the assistant can use in its answers, and who can find each one."
        title="Knowledge"
      />

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const words = draft.trim();
          setSearchParams(words ? { q: words } : {});
        }}
        role="search"
      >
        <SearchInput
          aria-label="Search pages and emails"
          className="h-11"
          containerClassName="min-w-0 flex-1"
          maxLength={4000}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Search pages and emails"
          value={draft}
        />
        <Button className="h-11" type="submit">Search</Button>
      </form>
      <p className="mt-2 max-w-[70ch] text-13 text-pretty text-muted-foreground">
        Finds the words you type in the titles and text of pages and emails. It doesn't look for words that mean the same thing yet, and imported chats are searched by the assistant, not here.
      </p>

      <div className="mt-10">
        {submitted ? (
          <SearchResults
            appFor={(resourceId) => library.data?.sources.find((source) => source.id === resourceId)?.app ?? null}
            onClear={() => setSearchParams({})}
            query={submitted}
            workspaceId={workspaceId}
          />
        ) : library.isPending ? (
          <SkeletonList label="Loading knowledge" rows={5} />
        ) : library.isError ? (
          <ErrorState onRetry={() => void library.refetch()} retrying={library.isFetching} title="Knowledge didn't load" />
        ) : (
          <Library access={access} chats={library.data.chats} chatsFailed={library.data.chatsFailed} sources={library.data.sources} />
        )}
      </div>
    </Page>
  );
}

type LibraryProps = {
  sources: KnowledgeSource[];
  chats: KnowledgeChat[];
  chatsFailed: boolean;
  access: (value: Access) => string;
};

function Library({ sources, chats, chatsFailed, access }: LibraryProps) {
  const [kind, setKind] = useState<Kind>("all");
  const kinds: { value: Kind; label: string }[] = [
    { value: "all", label: "All" },
    ...(sources.some((source) => source.app === "notion") ? [{ value: "notion" as const, label: "Notion" }] : []),
    ...(sources.some((source) => source.app === "gmail") ? [{ value: "gmail" as const, label: "Gmail" }] : []),
    ...(chats.length > 0 ? [{ value: "whatsapp" as const, label: "WhatsApp" }] : []),
  ];
  const showing = kinds.some((option) => option.value === kind) ? kind : "all";
  const shownSources = showing === "all" ? sources : sources.filter((source) => source.app === showing);
  const showChats = showing === "all" || showing === "whatsapp";

  if (sources.length === 0 && chats.length === 0) {
    return (
      <>
        {chatsFailed && <Notice className="mb-6" tone="warning">Imported chats couldn't be loaded just now.</Notice>}
        <EmptyState
          action={<Link className={buttonVariants({ variant: "outline" })} to="/integrations">Go to Integrations</Link>}
          icon={<BookOpenText />}
          title="Nothing has been shared with ProjectOS yet"
        >
          Choose Notion pages or Gmail conversations in Integrations, or import a WhatsApp chat. They'll be listed here, and the assistant can use them in its answers.
        </EmptyState>
      </>
    );
  }

  const tally = (["ready", "reading", "waiting", "failed"] as const)
    .map((state) => ({ state, total: shownSources.filter((source) => source.state === state).length }))
    .filter(({ total }) => total > 0)
    .map(({ state, total }) => `${total} ${{ ready: "ready", reading: "being read", waiting: "waiting to be read", failed: "couldn't be read" }[state]}`);

  return (
    <div className="space-y-10">
      {kinds.length > 2 && <Segmented label="Show" onChange={setKind} options={kinds} value={showing} />}

      {showing !== "whatsapp" && (
        <Section description={tally.length > 0 ? `${tally.join(", ")}.` : undefined} title="Pages and emails">
          {shownSources.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">No pages or emails have been shared yet.</p>
          ) : (
            <List>{shownSources.map((source) => <SourceRow access={access(source.access)} key={source.id} source={source} />)}</List>
          )}
        </Section>
      )}

      {showChats && (chats.length > 0 || chatsFailed) && (
        <Section description="Exported from WhatsApp and imported here. The assistant can quote them; they're not kept in sync." title="Imported chats">
          {chatsFailed ? (
            <Notice tone="warning">Imported chats couldn't be loaded just now.</Notice>
          ) : (
            <List>{chats.map((chat) => <ChatRow access={access(chat.access)} chat={chat} key={chat.id} />)}</List>
          )}
        </Section>
      )}

      <p className="max-w-[70ch] text-13 text-pretty text-muted-foreground">
        Calendars aren't listed because nothing from them is stored: the assistant reads them when you ask. To share more, or to stop sharing something, go to{" "}
        <Link className="rounded-sm font-semibold text-brand hover:underline" to="/integrations">Integrations</Link>.
      </p>
    </div>
  );
}

function AccessLabel({ access, label }: { access: Access; label: string }) {
  const Icon = access.kind === "only-you" || access.kind === "nobody-yet" ? Lock : UsersRound;
  return <span className="inline-flex min-w-0 items-center gap-1.5"><Icon aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{label}</span></span>;
}

function OpenLink({ url, title, app }: { url: string; title: string; app: string }) {
  return (
    <a aria-label={`Open ${title} in ${app}`} className="inline-flex shrink-0 items-center gap-1 rounded-sm text-13 font-semibold text-brand hover:underline" href={url} rel="noreferrer" target="_blank">
      Open<ArrowUpRight aria-hidden="true" className="size-3.5" />
    </a>
  );
}

function Row({ logo, title, meta, note, end }: { logo: ReactNode; title: ReactNode; meta: ReactNode; note?: ReactNode; end?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
      {logo}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium wrap-anywhere">{title}</p>
        <MetaList className="mt-1 text-13 text-muted-foreground">{meta}</MetaList>
        {note && <p className="mt-1 text-13 text-pretty text-muted-foreground">{note}</p>}
      </div>
      {end}
    </li>
  );
}

function SourceRow({ source, access }: { source: KnowledgeSource; access: string }) {
  const { tone, label } = readStates[source.state];
  // Only the people who manage a source can see who it's shared with, and only they can have it read again.
  const canFix = source.access.kind !== "shared-with-you";
  return (
    <Row
      end={source.url ? <OpenLink app={appNames[source.app]} title={source.title} url={source.url} /> : undefined}
      logo={<AppLogo app={source.app} />}
      meta={(
        <>
          <Status pulse={source.state === "reading"} tone={tone}>{label}</Status>
          <AccessLabel access={source.access} label={access} />
          {source.editedAt && <span>Edited in {appNames[source.app]} <TimeAgo value={source.editedAt} /></span>}
          {source.state === "ready" && source.readAt && <span>Read <TimeAgo value={source.readAt} /></span>}
        </>
      )}
      note={source.state === "failed"
        ? (canFix ? <>Answers can't use it until it's read. <Link className="rounded-sm font-semibold text-brand hover:underline" to="/integrations">Try again in Integrations</Link></> : "Answers can't use it until it's read. Whoever shared it can try again.")
        : undefined}
      title={source.title}
    />
  );
}

function ChatRow({ chat, access }: { chat: KnowledgeChat; access: string }) {
  return (
    <Row
      logo={<AppLogo app="whatsapp" />}
      meta={(
        <>
          <span>{count(chat.messages, "message")}</span>
          <AccessLabel access={chat.access} label={access} />
          {chat.importedAt && <span>Imported <TimeAgo value={chat.importedAt} /></span>}
        </>
      )}
      title={chat.title}
    />
  );
}

type SearchResultsProps = { workspaceId: string | null; query: string; onClear: () => void; appFor: (resourceId: string) => "notion" | "gmail" | null };

function SearchResults({ workspaceId, query, onClear, appFor }: SearchResultsProps) {
  const search = useKnowledgeSearch(workspaceId, query);
  const terms = searchTerms(query);
  const results = search.data ?? [];
  const clear = <Button onClick={onClear} size="sm" variant="ghost"><X aria-hidden="true" />Clear search</Button>;

  if (search.isPending) return <SkeletonList label="Searching" rows={3} />;
  if (search.isError) return <ErrorState onRetry={() => void search.refetch()} retrying={search.isFetching} title="The search didn't work">Check your connection, then try again. If it keeps failing, ask the assistant instead.</ErrorState>;
  if (results.length === 0) {
    return (
      <EmptyState action={clear} icon={<BookOpenText />} title={`Nothing matches “${query}”`}>
        Try other words, or fewer of them. The search finds the words you type, not ones that mean the same thing.
      </EmptyState>
    );
  }
  return (
    <Section action={clear} description="The passages that contain your words, from the pages and emails you can open." title={`${count(results.length, "result")} for “${query}”`}>
      <List>{results.map((result) => <ResultRow app={appFor(result.resourceId) ?? appFromUrl(result.url)} key={result.id} result={result} terms={terms} />)}</List>
    </Section>
  );
}

/** For a source missing from the list, such as one shared since the list loaded. */
function appFromUrl(url: string | null): "notion" | "gmail" {
  return url?.startsWith("https://mail.google.com/") ? "gmail" : "notion";
}

/** The text, with the words that were searched for marked. */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  return highlight(text, terms).map((piece, index) => (piece.match
    ? <mark className="rounded-sm bg-accent-strong px-0.5 text-foreground" key={index}>{piece.text}</mark>
    : <span key={index}>{piece.text}</span>));
}

function ResultRow({ result, terms, app }: { result: KnowledgeResult; terms: string[]; app: "notion" | "gmail" }) {
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3">
        <AppLogo app={app} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium wrap-anywhere"><Marked terms={terms} text={result.title} /></h3>
          <MetaList className="mt-0.5 text-13 text-muted-foreground">
            <span>{appNames[app]}</span>
            {result.locator && <span>{result.locator}</span>}
            <span>Read <TimeAgo value={result.indexedAt} /></span>
          </MetaList>
        </div>
        {result.url && <OpenLink app={appNames[app]} title={result.title} url={result.url} />}
      </div>
      {/* Under the title on wider screens; the full width of the row on a phone. */}
      <p className="mt-2.5 text-sm text-pretty wrap-anywhere text-muted-foreground sm:pl-12">
        <Marked terms={terms} text={excerptAround(result.excerpt, terms)} />
      </p>
    </li>
  );
}
