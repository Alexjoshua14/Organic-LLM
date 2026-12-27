/**
 * The orchestrator's checkpoint comment (COA-916): a short, fixed shape that any model can
 * write to a ticket and any other model can resume from. The ticket is the only store.
 */

export const CHECKPOINT_HEADER = "**Organic checkpoint**";
export const CHECKPOINT_MAX_CHARS = 2_000;
export const CHECKPOINT_MAX_ITEMS = 8;
export const CHECKPOINT_ITEM_MAX_CHARS = 200;

const SECTIONS = [
  ["goal", "Goal"],
  ["done", "Done"],
  ["inProgress", "In progress"],
  ["next", "Next"],
  ["blockers", "Blockers"],
  ["links", "Links"],
] as const;

export type CheckpointSection = (typeof SECTIONS)[number][0];
export type Checkpoint = Record<CheckpointSection, string[]>;

const SECRET_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["a bearer token", /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/i],
  ["a signed token", /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["an API key", /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["credentials in a URL", /:\/\/[^/\s:@]+:[^/\s:@]+@/],
  ["a password or secret value", /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S{6,}/i],
  ["a Claude session link", /claude\.ai\/code\/session_/i],
];

/** Names the first kind of secret found, so the write can be refused without echoing it. */
export function findSecret(text: string): string | null {
  return SECRET_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export function composeCheckpoint(
  input: Partial<Checkpoint>,
  now: Date
): { ok: true; body: string } | { ok: false; error: string } {
  const sections: string[] = [];

  for (const [key, title] of SECTIONS) {
    const items = (input[key] ?? []).map(oneLine).filter(Boolean);

    if (items.length > CHECKPOINT_MAX_ITEMS) {
      return { ok: false, error: `${title} takes at most ${CHECKPOINT_MAX_ITEMS} items.` };
    }
    if (items.some((item) => item.length > CHECKPOINT_ITEM_MAX_CHARS)) {
      return {
        ok: false,
        error: `Each ${title} item must be ${CHECKPOINT_ITEM_MAX_CHARS} characters or fewer.`,
      };
    }
    if (items.length > 0) {
      sections.push(`**${title}**\n${items.map((item) => `- ${item}`).join("\n")}`);
    }
  }

  if (sections.length === 0) return { ok: false, error: "The checkpoint is empty." };

  const body = [`${CHECKPOINT_HEADER} · ${now.toISOString()}`, ...sections].join("\n\n");

  if (body.length > CHECKPOINT_MAX_CHARS) {
    return {
      ok: false,
      error: `The checkpoint is ${body.length} characters; keep it under ${CHECKPOINT_MAX_CHARS}. Summarise and link instead.`,
    };
  }

  const secret = findSecret(body);

  if (secret) {
    return {
      ok: false,
      error: `The checkpoint looks like it contains ${secret}. Remove it and save again.`,
    };
  }

  return { ok: true, body };
}

/** Null when the comment is not a checkpoint. */
export function parseCheckpoint(body: string): Checkpoint | null {
  const lines = body.slice(0, CHECKPOINT_MAX_CHARS).split("\n");

  if (!lines[0]?.startsWith(CHECKPOINT_HEADER)) return null;

  const checkpoint: Checkpoint = {
    goal: [],
    done: [],
    inProgress: [],
    next: [],
    blockers: [],
    links: [],
  };
  let section: CheckpointSection | null = null;

  for (const line of lines.slice(1)) {
    const heading = SECTIONS.find(([, title]) => line.trim() === `**${title}**`);

    if (heading) {
      section = heading[0];
      continue;
    }

    const item = /^[-*] (.+)$/.exec(line.trim())?.[1];

    if (section && item) checkpoint[section].push(item);
  }

  return checkpoint;
}
