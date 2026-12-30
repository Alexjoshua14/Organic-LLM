"use client";

import type { CSSProperties, ReactNode } from "react";
import type { OrganicToolCallPresenceProps } from "./organic-tool-call-presence";
import type { RabbitHoleGenerationFeed } from "@/hooks/use-sidebar-activity";
import type { RabbitHoleNodeStatus } from "@/lib/rabbit-holes/node-status";
import type { RabbitHoleStep, SessionSignal } from "@/lib/sidebar/session-signal";

import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronRight, Search } from "lucide-react";

import { ToolResultInlineRow, ToolResultPinButton } from "./tool-result-inline";
import styles from "./rabbit-hole-tool-presence.module.css";

import { SessionGlyph } from "@/components/sidebar/session-glyph";
import { useRabbitHoleGeneration } from "@/hooks/use-sidebar-activity";
import { SHOW_TOOL_DETAILS } from "@/lib/chat/tool-details-visibility";
import { httpUrl } from "@/lib/schemas/gen-ui/shared";
import { cn } from "@/lib/utils";

/**
 * Rabbit-hole tool results drawn as what they are: explorations made of article nodes.
 * Each tool renders its payload in its own shape (a session tree, an article's key points
 * or outline, ranked explorations with the articles that matched) in the rabbit-hole app's
 * type and path-rail grammar — never the generic tool pill that web search uses.
 * See docs/design/rabbit-hole-tool-presence.md.
 */

const PENDING_LABELS: Record<string, string> = {
  create_rabbit_hole: "Starting a rabbit hole…",
  create_rabbit_hole_node: "Adding a branch…",
  generate_rabbit_hole_node: "Adding a branch…",
  branch_rabbit_hole_node: "Adding a branch…",
  propose_rabbit_hole_node: "Proposing a branch…",
  navigate_rabbit_hole_node: "Moving to a branch…",
  list_rabbit_holes: "Opening your rabbit holes…",
  search_rabbit_holes: "Searching your rabbit holes…",
  get_rabbit_hole: "Reading a rabbit hole…",
  get_rabbit_hole_node: "Reading an article…",
  get_rabbit_hole_node_section: "Reading a section…",
  search_rabbit_hole_context: "Searching this rabbit hole…",
  read_rabbit_hole_node: "Reading an article…",
  inspect_rabbit_hole_graph: "Looking over the graph…",
};

const DRAWER_DONE: Record<string, string> = {
  navigate_rabbit_hole_node: "Moved to this branch",
  propose_rabbit_hole_node: "Branch proposed",
  search_rabbit_hole_context: "Searched this rabbit hole",
  read_rabbit_hole_node: "Article read",
  inspect_rabbit_hole_graph: "Graph inspected",
};

const CREATE_TOOLS = new Set([
  "create_rabbit_hole",
  "create_rabbit_hole_node",
  "generate_rabbit_hole_node",
  "branch_rabbit_hole_node",
]);
// These drawer tools historically open a node in place rather than leaving the conversation.
const DRAWER_TOOLS = new Set(["generate_rabbit_hole_node", "navigate_rabbit_hole_node"]);

/** Folded result rows shown in search and list before the "more" disclosure. */
const GLANCE_SESSIONS = 4;
/** Matched articles drawn under one search hit. */
const GLANCE_MATCHES = 3;
/** Rows of a session tree or outline shown before folding. */
const GLANCE_ROWS = 7;
/** Key takeaways shown at a glance when a read returned them. */
const GLANCE_TAKEAWAYS = 3;

const WORKING: SessionSignal = { kind: "working", step: "sources" };
const sourceUrlSchema = httpUrl();
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Reads one node's generation status (and key points once written); `null` if unreadable. */
export type RabbitHoleNodeStatusLoader = (
  sessionId: string,
  nodeId: string
) => Promise<RabbitHoleNodeStatus | null>;

/** Whether a session is generating, from the shared activity poll. Injectable for tests. */
export type RabbitHoleGenerationFeedHook = (sessionId: string | null) => RabbitHoleGenerationFeed;

export function isRabbitHoleToolName(toolName: string): boolean {
  return Object.hasOwn(PENDING_LABELS, toolName.toLowerCase());
}

// ─── Payload reading ─────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;

function record(value: unknown): Rec | null {
  if (typeof value === "string") {
    try {
      return record(JSON.parse(value));
    } catch {
      return null;
    }
  }

  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;
}

function records(value: unknown): Rec[] {
  return Array.isArray(value)
    ? value.flatMap((item): Rec[] => {
        const entry = record(item);

        return entry ? [entry] : [];
      })
    : [];
}

function text(...values: unknown[]): string | null {
  return (
    values.find((value): value is string => typeof value === "string" && !!value.trim())?.trim() ??
    null
  );
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && !!item.trim())
    : [];
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

// Build the destination ourselves: tool output never supplies an arbitrary link or protocol.
function sessionHref(value: unknown): string | null {
  const id = text(value);

  return id ? `/rabbitholes?sessionId=${encodeURIComponent(id)}` : null;
}

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/** UTC so a server render and the client agree. */
function shortDate(value: unknown): string | null {
  const iso = text(value);
  const time = iso ? Date.parse(iso) : Number.NaN;

  if (Number.isNaN(time)) return null;
  const date = new Date(time);

  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function joinMeta(...parts: Array<string | null | false | undefined>): string {
  return parts.filter(Boolean).join(" · ");
}

// ─── Shared pieces ───────────────────────────────────────────────────────────

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Marks the query terms that matched, so a hit shows why it was returned. */
function Highlighted({ value, terms }: { value: string; terms: string[] }) {
  const usable = terms.filter((term) => term.length > 1).slice(0, 12);

  if (usable.length === 0) return <>{value}</>;
  const pattern = new RegExp(`(${usable.map(escapeRegExp).join("|")})`, "gi");
  const lowered = new Set(usable.map((term) => term.toLowerCase()));

  return (
    <>
      {value.split(pattern).map((part, index) =>
        lowered.has(part.toLowerCase()) ? (
          <mark key={index} className={styles.match}>
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}

type TreeRow = {
  id: string;
  title: ReactNode;
  orientation?: string | null;
  depth: number;
  /** root: an exploration's first article; new: just added; generating: being written; context: a parent shown for placement. */
  tone?: "root" | "new" | "generating" | "context";
  meta?: string | null;
};

/** The path-rail grammar: a stem, a dot per article, indentation for depth. */
function NodeTree({ rows, label }: { rows: TreeRow[]; label: string }) {
  return (
    <ul aria-label={label} className={styles.tree}>
      {rows.map((row) => (
        <li
          key={row.id}
          className={styles.node}
          data-tone={row.tone}
          style={{ "--depth": Math.min(row.depth, 4) } as CSSProperties}
        >
          {row.depth > 0 && <span aria-hidden="true" className={styles.elbow} />}
          <span className={styles.nodeTitle}>
            {row.title}
            {row.orientation && (
              <span className={cn(styles.question, "block")}>{row.orientation}</span>
            )}
          </span>
          {row.meta && <span className={styles.nodeMeta}>{row.meta}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Orders a parent-linked node list depth-first so the tree reads top to bottom. */
function treeRows(
  nodes: Rec[],
  { generatingNodeId, rootNodeId }: { generatingNodeId: string | null; rootNodeId: string | null }
): TreeRow[] {
  const entries = nodes.flatMap((node) => {
    const id = text(node.nodeId);

    return id
      ? [
          {
            id,
            title: text(node.title) ?? "Untitled",
            parent: text(node.parentNodeId),
            orientation: text(node.orientation),
          },
        ]
      : [];
  });
  const ids = new Set(entries.map((entry) => entry.id));
  const children = new Map<string | null, typeof entries>();

  for (const entry of entries) {
    const parent = entry.parent && ids.has(entry.parent) ? entry.parent : null;

    children.set(parent, [...(children.get(parent) ?? []), entry]);
  }

  const rows: TreeRow[] = [];
  const seen = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    for (const entry of children.get(parent) ?? []) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      const generating = entry.id === generatingNodeId;

      rows.push({
        id: entry.id,
        title: entry.title,
        orientation: entry.orientation,
        depth,
        tone: generating
          ? "generating"
          : entry.id === rootNodeId || depth === 0
            ? "root"
            : undefined,
        meta: generating ? "writing" : null,
      });
      visit(entry.id, depth + 1);
    }
  };

  visit(null, 0);

  return rows;
}

/** Native disclosure: secondary information that stays folded until asked for. */
function Disclosure({
  label,
  children,
  onOpen,
}: {
  label: string;
  children: ReactNode;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <details
      className={styles.disclosure}
      onToggle={(event) => {
        const next = event.currentTarget.open;

        setOpen(next);
        if (next) onOpen?.();
      }}
    >
      <summary className="organic-focus">
        <ChevronRight aria-hidden="true" size={12} />
        {label}
      </summary>
      {open && <div className={styles.panel}>{children}</div>}
    </details>
  );
}

/** True once the element has been on screen; true at once where IntersectionObserver is missing. */
function useInView<T extends Element>(): [(node: T | null) => void, boolean] {
  const [node, setNode] = useState<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);

      return;
    }
    const observer = new IntersectionObserver(([entry]) => setInView(!!entry?.isIntersecting));

    observer.observe(node);

    return () => observer.disconnect();
  }, [node]);

  return [setNode, inView];
}

/** Where a just-created article stands, as the card shows it. */
type CreationPhase =
  | { kind: "snapshot"; writing: boolean }
  | { kind: "working"; step: RabbitHoleStep | null }
  | { kind: "ready" }
  | { kind: "stalled" }
  | { kind: "unknown" };

/**
 * Keeps a creation card true to its rabbit hole without a poller of its own. The shared activity
 * poll (the sidebar's, which runs only while something is working) says whether this node is
 * still generating and at which step. When it is not, one narrow status read, made only once
 * the card is on screen, says how it ended and brings the key points.
 */
function useCreationStatus({
  target,
  snapshotWriting,
  load,
  useFeed,
}: {
  target: { sessionId: string; nodeId: string } | null;
  snapshotWriting: boolean;
  load?: RabbitHoleNodeStatusLoader;
  useFeed: RabbitHoleGenerationFeedHook;
}) {
  const feed = useFeed(target && load ? target.sessionId : null);
  const live = target && feed.entry?.nodeId === target.nodeId ? feed.entry : null;
  const [status, setStatus] = useState<RabbitHoleNodeStatus | null | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const [observe, inView] = useInView<HTMLParagraphElement>();
  // A ref, not state: two triggers in one tick must not start two reads.
  const inFlight = useRef(false);
  const sessionId = target?.sessionId;
  const nodeId = target?.nodeId;

  const read = useCallback(() => {
    if (!sessionId || !nodeId || !load || inFlight.current) return;
    inFlight.current = true;
    setReading(true);
    load(sessionId, nodeId)
      .then(setStatus, () => setStatus(null))
      .finally(() => {
        inFlight.current = false;
        setReading(false);
      });
  }, [sessionId, nodeId, load]);

  const settled = status !== undefined && status?.state !== "working";

  useEffect(() => {
    if (feed.loaded && !live && inView && !settled) read();
  }, [feed.loaded, live, inView, settled, read]);

  const phase: CreationPhase = live
    ? { kind: "working", step: live.step }
    : status === undefined
      ? { kind: "snapshot", writing: snapshotWriting }
      : status === null
        ? { kind: "unknown" }
        : status.state === "working"
          ? { kind: "working", step: status.step }
          : { kind: status.state };
  const keyPoints =
    status && (status.state === "ready" || status.state === "working") ? status.keyPoints : [];

  return { phase, keyPoints, reading, read, observe };
}

/** The article is being written (as opposed to finished, with only branch ideas left). */
function isWriting(phase: CreationPhase): boolean {
  return (
    (phase.kind === "working" && phase.step !== "branch_suggestions") ||
    (phase.kind === "snapshot" && phase.writing)
  );
}

function phaseLabel(phase: CreationPhase): string | null {
  switch (phase.kind) {
    case "working":
      return phase.step === "sources"
        ? "finding sources"
        : phase.step === "branch_suggestions"
          ? "article ready · suggesting branches"
          : "writing the article";
    case "snapshot":
      return phase.writing ? "writing the article" : null;
    case "ready":
      return "article ready";
    case "stalled":
      return "article stalled";
    case "unknown":
      return null;
  }
}

function KeyPointsPanel({
  id,
  phase,
  points,
  reading,
}: {
  id: string;
  phase: CreationPhase;
  points: string[];
  reading: boolean;
}) {
  const message = reading
    ? "Loading key points…"
    : phase.kind === "stalled"
      ? "The article stopped before it was written."
      : isWriting(phase)
        ? "Key points appear once the article is written."
        : "No key points for this article.";

  return (
    <div className={styles.keyPointsPanel} id={id}>
      {points.length > 0 ? (
        <Takeaways points={points} />
      ) : (
        <p aria-live="polite" className={styles.quiet}>
          {message}
        </p>
      )}
    </div>
  );
}

/** "Lead: rest" or "Lead — rest" gets a bold lead, so a list of sentences scans. */
function splitLead(point: string): [string | null, string] {
  const match = /^(.{3,60}?)(:\s+|\s+[—–]\s+)(.+)$/s.exec(point);

  return match ? [match[1]!, match[3]!] : [null, point];
}

/** One toggle at the foot of a list: reveals the rest in place, then offers Show less. */
function ShowMore({
  controls,
  expanded,
  hidden,
  onToggle,
}: {
  controls: string;
  expanded: boolean;
  hidden: number;
  onToggle: () => void;
}) {
  return (
    <button
      aria-controls={controls}
      aria-expanded={expanded}
      className={cn(styles.moreToggle, "organic-focus")}
      type="button"
      onClick={onToggle}
    >
      <ChevronDown aria-hidden="true" size={12} />
      {expanded ? "Show less" : `Show ${hidden} more`}
    </button>
  );
}

/** Numbered, spaced takeaways: one idea per row, numerals in their own column. */
function Takeaways({ points, start = 0, id }: { points: string[]; start?: number; id?: string }) {
  return (
    <ol className={styles.takeaways} id={id}>
      {points.map((point, index) => {
        const [lead, rest] = splitLead(point);

        return (
          <li key={index}>
            <span aria-hidden="true" className={styles.takeawayIndex}>
              {String(start + index + 1).padStart(2, "0")}
            </span>
            <span className={styles.takeawayText}>
              {lead && <strong>{lead}. </strong>}
              {rest}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ToolDetails({ output }: { output: unknown }) {
  return (
    <Disclosure label="Tool details">
      <pre className={styles.raw}>{formatOutput(output)}</pre>
    </Disclosure>
  );
}

function formatOutput(value: unknown): string {
  if (typeof value === "string") return value;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "Tool details could not be displayed.";
  }
}

/** An exploration's title in Commissioner, the rabbit-hole app's voice. */
function ExplorationTitle({ children, size = "lg" }: { children: ReactNode; size?: "lg" | "md" }) {
  return <h3 className={cn(styles.title, size === "md" && styles.titleMd)}>{children}</h3>;
}

/** The way into an exploration: a tinted button, not a bare link. */
function OpenRabbitHole({ href, label = "Open rabbit hole" }: { href: string; label?: string }) {
  return (
    <a className={cn(styles.openButton, "organic-focus organic-focus-solid")} href={href}>
      {label}
      <ArrowUpRight aria-hidden="true" size={14} />
    </a>
  );
}

/** The card's action row: the primary way in, then any secondary toggles. */
function Actions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

function Meta({
  children,
  statusRef,
}: {
  children: ReactNode;
  statusRef?: (node: HTMLParagraphElement | null) => void;
}) {
  return (
    <p
      ref={statusRef}
      aria-atomic="true"
      className={styles.meta}
      data-rabbit-hole-status=""
      role="status"
    >
      {children}
    </p>
  );
}

function ViewArticle({ nodeId, onOpen }: { nodeId: string; onOpen: (nodeId: string) => void }) {
  return (
    <button
      className={cn(styles.openButton, "organic-focus organic-focus-solid")}
      data-rabbit-hole-open-node={nodeId}
      type="button"
      onClick={() => onOpen(nodeId)}
    >
      View article
      <ArrowUpRight aria-hidden="true" size={14} />
    </button>
  );
}

// ─── Views, one per payload shape ────────────────────────────────────────────

function subjectOf(args: Rec | null): string | null {
  return text(args?.title, args?.label, args?.query, args?.question);
}

function PendingView({ toolKey, args }: { toolKey: string; args: Rec | null }) {
  const subject = subjectOf(args);
  const label =
    toolKey === "get_rabbit_hole_node" && args?.view === "sources"
      ? "Reading article sources…"
      : toolKey === "get_rabbit_hole_node" && args?.view === "summary"
        ? "Reading an article summary…"
        : (PENDING_LABELS[toolKey] ?? "Exploring…");

  return (
    <>
      <Meta>
        <SessionGlyph className={styles.glyph} experience="rabbitHole" signal={WORKING} />
        {label}
      </Meta>
      {subject && <ExplorationTitle>{subject}</ExplorationTitle>}
    </>
  );
}

function ErrorView({
  args,
  result,
  output,
}: {
  args: Rec | null;
  result: Rec | null;
  output: unknown;
}) {
  const subject = subjectOf(args);
  const error = text(result?.error, typeof output === "string" ? output : null);

  return (
    <>
      <Meta>Rabbit hole action failed</Meta>
      {subject && <ExplorationTitle>{subject}</ExplorationTitle>}
      {error && <p className={styles.error}>{error}</p>}
    </>
  );
}

/** A write whose node could not be read back: say so, without claiming it was made. */
function UnconfirmedView({ args, result }: { args: Rec | null; result: Rec }) {
  const subject = text(result.title) ?? subjectOf(args);

  return (
    <>
      <Meta>Rabbit hole write not confirmed</Meta>
      {subject && <ExplorationTitle>{subject}</ExplorationTitle>}
    </>
  );
}

function CreateView({
  toolKey,
  args,
  result,
  loadNodeStatus,
  useFeed,
  onOpenNode,
}: {
  toolKey: string;
  args: Rec | null;
  result: Rec;
  loadNodeStatus?: RabbitHoleNodeStatusLoader;
  useFeed: RabbitHoleGenerationFeedHook;
  onOpenNode: (nodeId: string) => void;
}) {
  const root = toolKey === "create_rabbit_hole";
  const title = text(result.title, args?.title, args?.label, args?.query) ?? "Untitled";
  const question = text(args?.query, args?.question);
  const sessionId = text(result.sessionId);
  const nodeId = text(result.nodeId);
  const parentTitle = text(result.parentTitle);
  const sessionName = text(result.sessionTitle);
  const href = sessionHref(sessionId);
  const drawerNode = DRAWER_TOOLS.has(toolKey) ? text(result.nodeId, result.activeNodeId) : null;
  const panelId = useId();
  const [keyPointsOpen, setKeyPointsOpen] = useState(false);
  const { phase, keyPoints, reading, read, observe } = useCreationStatus({
    target: sessionId && nodeId ? { sessionId, nodeId } : null,
    snapshotWriting: result.status === "generating",
    load: loadNodeStatus,
    useFeed,
  });
  const writing = isWriting(phase);
  const nodeTone = writing ? "generating" : phase.kind === "stalled" ? undefined : "new";
  const nodeMeta = writing
    ? "writing"
    : phase.kind === "stalled"
      ? "stalled"
      : phase.kind === "ready" || phase.kind === "working"
        ? "ready"
        : "new";
  const canShowKeyPoints = Boolean(sessionId && nodeId && loadNodeStatus);

  const toggleKeyPoints = () => {
    const next = !keyPointsOpen;

    setKeyPointsOpen(next);
    if (next && keyPoints.length === 0) read();
  };

  return (
    <>
      <Meta statusRef={observe}>
        {phase.kind === "working" && (
          <SessionGlyph
            className={styles.glyph}
            experience="rabbitHole"
            signal={{ kind: "working", step: phase.step }}
          />
        )}
        {joinMeta(root ? "Rabbit hole created" : "Branch created", phaseLabel(phase))}
      </Meta>
      {root ? (
        <>
          <ExplorationTitle>{title}</ExplorationTitle>
          <NodeTree
            label="The new rabbit hole"
            rows={[
              {
                id: "root",
                title: question && question !== title ? question : "First article",
                depth: 0,
                tone: nodeTone,
                meta: nodeMeta,
              },
            ]}
          />
        </>
      ) : (
        <>
          {sessionName && <ExplorationTitle size="md">{sessionName}</ExplorationTitle>}
          <NodeTree
            label="Where the branch attaches"
            rows={[
              ...(parentTitle
                ? [{ id: "parent", title: parentTitle, depth: 0, tone: "context" as const }]
                : []),
              { id: "new", title, depth: parentTitle ? 1 : 0, tone: nodeTone, meta: nodeMeta },
            ]}
          />
        </>
      )}
      {(drawerNode || href || canShowKeyPoints) && (
        <Actions>
          {drawerNode ? (
            <ViewArticle nodeId={drawerNode} onOpen={onOpenNode} />
          ) : (
            href && <OpenRabbitHole href={href} />
          )}
          {canShowKeyPoints && (
            <button
              aria-controls={panelId}
              aria-expanded={keyPointsOpen}
              className={cn(styles.toggle, "organic-focus")}
              type="button"
              onClick={toggleKeyPoints}
            >
              Key points
              <ChevronDown aria-hidden="true" size={14} />
            </button>
          )}
        </Actions>
      )}
      {keyPointsOpen && (
        <KeyPointsPanel id={panelId} phase={phase} points={keyPoints} reading={reading} />
      )}
    </>
  );
}

/** One result, folded to its title and meta; opens to its description, matched articles and Open. */
function SessionEntry({ hit, terms }: { hit: Rec; terms: string[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const title = text(hit.title) ?? "Untitled";
  const description = text(hit.description);
  const nodeCount = count(hit.nodeCount);
  const matches = records(hit.matchingNodes).slice(0, GLANCE_MATCHES);
  const href = sessionHref(hit.sessionId);

  return (
    <li className={styles.entry} data-open={open || undefined}>
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className={cn(styles.entryRow, "organic-focus")}
        type="button"
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.entryTitle}>
          <Highlighted terms={terms} value={title} />
        </span>
        <span className={styles.entryMeta}>
          {joinMeta(nodeCount !== null && plural(nodeCount, "article"), shortDate(hit.updatedAt))}
        </span>
        <ChevronDown aria-hidden="true" className={styles.entryChevron} size={14} />
      </button>
      {open && (
        <div className={styles.entryPanel} id={panelId}>
          {description && description !== title && (
            <p className={styles.description}>
              <Highlighted terms={terms} value={description} />
            </p>
          )}
          {matches.length > 0 && (
            <NodeTree
              label={`Matching articles in ${title}`}
              rows={matches.map((node, index) => ({
                id: text(node.nodeId) ?? String(index),
                title: <Highlighted terms={terms} value={text(node.title) ?? "Untitled"} />,
                depth: 0,
              }))}
            />
          )}
          {href && (
            <Actions>
              <OpenRabbitHole href={href} />
            </Actions>
          )}
        </div>
      )}
    </li>
  );
}

function ExplorationsView({
  label,
  query,
  hits,
  total,
  terms,
  emptyText,
}: {
  label: string;
  query: string | null;
  hits: Rec[];
  total: number;
  terms: string[];
  emptyText: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const linked = hits.filter((hit) => sessionHref(hit.sessionId));
  const hidden = Math.max(0, linked.length - GLANCE_SESSIONS);
  const shown = expanded ? linked : linked.slice(0, GLANCE_SESSIONS);

  return (
    <>
      <header className={styles.searchLabel}>
        {query ? (
          <span className={styles.queryLine} title={query}>
            <Search aria-hidden="true" size={11} />
            <span className="sr-only">{label}: </span>
            <span className={styles.queryText}>{query}</span>
          </span>
        ) : (
          <span>{label}</span>
        )}
        <span aria-atomic="true" data-rabbit-hole-status="" role="status">
          {total === 0 ? "None found" : plural(total, "result")}
        </span>
      </header>
      {total === 0 ? (
        <p className={styles.quiet}>{emptyText}</p>
      ) : (
        <ol className={styles.entries} id={listId}>
          {shown.map((hit, index) => (
            <SessionEntry key={`${text(hit.sessionId)}-${index}`} hit={hit} terms={terms} />
          ))}
        </ol>
      )}
      {hidden > 0 && (
        <ShowMore
          controls={listId}
          expanded={expanded}
          hidden={hidden}
          onToggle={() => setExpanded((value) => !value)}
        />
      )}
    </>
  );
}

function SessionView({ result }: { result: Rec }) {
  const title = text(result.title) ?? "Untitled";
  const rows = treeRows(records(result.nodes), {
    generatingNodeId: text(result.generatingNodeId),
    rootNodeId: text(result.rootNodeId),
  });
  const nodeCount = count(result.nodeCount) ?? rows.length;
  const description = text(result.description);
  const rootQuestion = text(result.rootQuestion);
  const updated = shortDate(result.updatedAt);
  const href = sessionHref(result.sessionId);

  return (
    <>
      <Meta>{joinMeta(plural(nodeCount, "article"), updated && `updated ${updated}`)}</Meta>
      <ExplorationTitle>{title}</ExplorationTitle>
      {rootQuestion && rootQuestion !== title && rootQuestion !== description && (
        <p className={styles.question}>{rootQuestion}</p>
      )}
      {description && description !== title && <p className={styles.description}>{description}</p>}
      {rows.length > 0 && (
        <NodeTree label={`Articles in ${title}`} rows={rows.slice(0, GLANCE_ROWS)} />
      )}
      {href && (
        <Actions>
          <OpenRabbitHole href={href} />
        </Actions>
      )}
      {rows.length > GLANCE_ROWS && (
        <Disclosure label={`${rows.length - GLANCE_ROWS} more articles`}>
          <NodeTree label={`More articles in ${title}`} rows={rows.slice(GLANCE_ROWS)} />
        </Disclosure>
      )}
    </>
  );
}

function ArticleView({ result }: { result: Rec }) {
  const title = text(result.title) ?? "Untitled";
  const question = text(result.userQuestion);
  const summary = text(result.summary, result.preview);
  const takeaways = strings(result.keyTakeaways);
  const [allPoints, setAllPoints] = useState(false);
  const pointsId = useId();
  const hiddenPoints = Math.max(0, takeaways.length - GLANCE_TAKEAWAYS);
  const branches = Array.isArray(result.childNodeIds) ? result.childNodeIds.length : 0;
  const href = sessionHref(result.sessionId);
  const outline: TreeRow[] = records(result.sections).map((section, index) => ({
    id: text(section.id) ?? String(index),
    title: text(section.heading) ?? `Section ${index + 1}`,
    depth: 0,
  }));

  return (
    <>
      <Meta>
        {joinMeta(
          result.view === "summary" ? "Article summary read" : "Article read",
          outline.length > 0 && plural(outline.length, "section"),
          branches > 0 && plural(branches, "branch", "branches"),
          result.status === "generating" && "still writing"
        )}
      </Meta>
      <ExplorationTitle>{title}</ExplorationTitle>
      {question && question !== title && <p className={styles.question}>{question}</p>}
      {result.view === "summary" && (
        <p className={styles.question}>{summary ?? "No stored summary yet."}</p>
      )}
      {takeaways.length > 0 ? (
        <div>
          <Takeaways
            id={pointsId}
            points={allPoints ? takeaways : takeaways.slice(0, GLANCE_TAKEAWAYS)}
          />
          {hiddenPoints > 0 && (
            <ShowMore
              controls={pointsId}
              expanded={allPoints}
              hidden={hiddenPoints}
              onToggle={() => setAllPoints((value) => !value)}
            />
          )}
        </div>
      ) : (
        outline.length > 0 && (
          <NodeTree label={`Outline of ${title}`} rows={outline.slice(0, GLANCE_ROWS)} />
        )
      )}
      {href && (
        <Actions>
          <OpenRabbitHole href={href} />
        </Actions>
      )}
      {takeaways.length > 0 && outline.length > 0 && (
        <Disclosure label="Outline">
          <NodeTree label={`Outline of ${title}`} rows={outline} />
        </Disclosure>
      )}
      {takeaways.length === 0 && outline.length > GLANCE_ROWS && (
        <Disclosure label={`${outline.length - GLANCE_ROWS} more sections`}>
          <NodeTree label={`More of ${title}`} rows={outline.slice(GLANCE_ROWS)} />
        </Disclosure>
      )}
    </>
  );
}

function SourceList({ sources }: { sources: Rec[] }) {
  return (
    <ul className="grid list-none gap-stack-sm">
      {sources.map((source, index) => {
        const url = sourceUrlSchema.safeParse(source.url);
        const title = text(source.title, source.url) ?? "Source";
        const passages = strings(source.capturedPassages);

        return (
          <li key={text(source.sourceId, source.url) ?? index}>
            {url.success ? (
              <a
                className="organic-focus break-words underline"
                href={url.data}
                rel="noreferrer"
                target="_blank"
              >
                {title}
              </a>
            ) : (
              title
            )}
            <p className={styles.question}>
              {passages.length
                ? plural(passages.length, "captured passage")
                : "Source link · no captured passage"}
            </p>
            {passages.map((quote, passageIndex) => (
              <blockquote className={cn(styles.question, "whitespace-pre-wrap")} key={passageIndex}>
                {quote}
              </blockquote>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

function ArticleSourcesView({ result }: { result: Rec }) {
  const sources = records(result.sources);

  return (
    <>
      <Meta>{joinMeta("Article sources read", plural(sources.length, "source"))}</Meta>
      <ExplorationTitle>{text(result.title) ?? "Untitled"}</ExplorationTitle>
      {sources.length > 0 ? (
        <SourceList sources={sources} />
      ) : (
        <p className={styles.question}>No sources are stored for this article.</p>
      )}
    </>
  );
}

function SectionView({ result }: { result: Rec }) {
  const section = record(result.section);
  const heading = text(section?.heading) ?? "Section";
  const body = text(section?.text);
  const index = count(section?.index);
  const total = count(result.totalSections);
  const href = sessionHref(result.sessionId);
  const sources = records(section?.sourceLinks);

  return (
    <>
      <Meta>
        {joinMeta("Section read", index !== null && total !== null && `${index + 1} of ${total}`)}
      </Meta>
      <ExplorationTitle size="md">{heading}</ExplorationTitle>
      {body && <p className={styles.excerpt}>{body}</p>}
      {href && (
        <Actions>
          <OpenRabbitHole href={href} />
        </Actions>
      )}
      {body && (
        <Disclosure label="Read full section">
          <p className={cn(styles.question, "whitespace-pre-wrap")}>{body}</p>
          {sources.length > 0 && <SourceList sources={sources} />}
        </Disclosure>
      )}
    </>
  );
}

/** Drawer tools act on one node in place: a single node row with its action. */
function DrawerView({
  toolKey,
  args,
  result,
  onOpenNode,
}: {
  toolKey: string;
  args: Rec | null;
  result: Rec | null;
  onOpenNode: (nodeId: string) => void;
}) {
  const subject = text(result?.title, result?.nodeTitle) ?? subjectOf(args);
  const drawerNode =
    result?.ok === true && DRAWER_TOOLS.has(toolKey)
      ? text(result?.nodeId, result?.activeNodeId)
      : null;

  return (
    <>
      <Meta>{DRAWER_DONE[toolKey] ?? "Rabbit hole response"}</Meta>
      {subject && (
        <NodeTree
          label="Rabbit hole node"
          rows={[{ id: "node", title: subject, depth: 0, tone: drawerNode ? "new" : undefined }]}
        />
      )}
      {drawerNode && (
        <Actions>
          <ViewArticle nodeId={drawerNode} onOpen={onOpenNode} />
        </Actions>
      )}
    </>
  );
}

// ─── Entry ───────────────────────────────────────────────────────────────────

export const RabbitHoleToolPresence = memo(function RabbitHoleToolPresence({
  toolName,
  state,
  input,
  output,
  isPinned = false,
  onTogglePin,
  onOpenNode,
  loadNodeStatus,
  useGenerationFeed = useRabbitHoleGeneration,
  showToolDetails = SHOW_TOOL_DETAILS,
  className,
}: OrganicToolCallPresenceProps & {
  onOpenNode: (nodeId: string) => void;
  loadNodeStatus?: RabbitHoleNodeStatusLoader;
  /** Defaults to the shared activity poll; tests pass a fake. */
  useGenerationFeed?: RabbitHoleGenerationFeedHook;
  showToolDetails?: boolean;
}) {
  const key = toolName.toLowerCase();
  const args = record(input);
  const result = record(output);
  const pending = state === "in-flight";
  const failed = !pending && (state === "error" || result?.ok === false);
  const confirmed = result?.ok === true;

  let body: ReactNode;

  if (pending) {
    body = <PendingView args={args} toolKey={key} />;
  } else if (failed) {
    body = <ErrorView args={args} output={output} result={result} />;
  } else if (result && record(result.receipt)?.status === "pending") {
    body = <UnconfirmedView args={args} result={result} />;
  } else if (CREATE_TOOLS.has(key) && confirmed && result) {
    body = (
      <CreateView
        args={args}
        loadNodeStatus={loadNodeStatus}
        result={result}
        useFeed={useGenerationFeed}
        toolKey={key}
        onOpenNode={onOpenNode}
      />
    );
  } else if (key === "search_rabbit_holes" && result && Array.isArray(result.results)) {
    const hits = records(result.results);

    body = (
      <ExplorationsView
        emptyText="Nothing in your rabbit holes matches this yet."
        label="Searched your rabbit holes"
        query={text(result.query, args?.query)}
        hits={hits}
        terms={[...new Set(hits.flatMap((hit) => strings(hit.matchedTerms)))]}
        total={hits.length}
      />
    );
  } else if (key === "list_rabbit_holes" && result && Array.isArray(result.sessions)) {
    const sessions = records(result.sessions);

    body = (
      <ExplorationsView
        emptyText="No rabbit holes yet."
        label="Your rabbit holes"
        query={null}
        hits={sessions}
        terms={[]}
        total={count(result.totalCount) ?? sessions.length}
      />
    );
  } else if (key === "get_rabbit_hole" && confirmed && result) {
    body = <SessionView result={result} />;
  } else if (key === "get_rabbit_hole_node" && confirmed && result) {
    body =
      result.view === "sources" ? (
        <ArticleSourcesView result={result} />
      ) : (
        <ArticleView result={result} />
      );
  } else if (key === "get_rabbit_hole_node_section" && confirmed && result) {
    body = <SectionView result={result} />;
  } else if (CREATE_TOOLS.has(key) && !DRAWER_TOOLS.has(key)) {
    // Malformed or historical output: never claim the creation happened.
    body = <Meta>Rabbit hole response</Meta>;
  } else {
    body = <DrawerView args={args} result={result} toolKey={key} onOpenNode={onOpenNode} />;
  }

  const card = (
    <section
      className={cn("not-prose", styles.card, className)}
      data-organic-tool-presence={toolName}
      data-rabbit-hole-tool=""
      data-tool-state={pending ? "in-flight" : failed ? "error" : "complete"}
    >
      {body}
      {showToolDetails && !pending && output != null && <ToolDetails output={output} />}
    </section>
  );

  return pending ? (
    card
  ) : (
    <ToolResultInlineRow
      className={styles.inlineRow}
      isPinned={isPinned}
      pin={
        onTogglePin ? <ToolResultPinButton isPinned={isPinned} onTogglePin={onTogglePin} /> : null
      }
    >
      {card}
    </ToolResultInlineRow>
  );
});
