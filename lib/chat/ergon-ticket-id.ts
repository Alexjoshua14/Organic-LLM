/** Ergon ticket identifiers like `COA-902` or `ATLAS-4`. */

import { DEFAULT_ERGON_BASE_URL } from "@/lib/schemas/ergon-connection";

// API lookup accepts normalised keys. Automatic prose detection is deliberately
// stricter so model names, dates, standards and URL paths stay as written.
const TICKET_ID = /\b((?:[A-Z][A-Z0-9]+|[Cc][Oo][Aa])-\d+)\b/g;
// Key sizes (RSA-2048), architectures (X86-64), serial standards (RS-232) and fiscal or
// calendar periods (FY-2026, Q3-2025, H1-2026) read like keys but never are.
const NON_TICKET_PREFIX =
  /^(?:GPT|COVID|UTF|ISO|SHA|CVE|HTTP|RFC|TLS|AES|HMAC|IP|ISBN|SOC|WCAG|CSS|HTML|ARIA|IEC|SD|DALL|PCI|RSA|DSA|ECDSA|X86|X64|ARM|RS|FY|CY|Q[1-4]|H[12])-/;
const TICKET_ID_EXACT = /^[A-Za-z][A-Za-z0-9]+-\d+$/;

/** Normalize a candidate; returns null when it is not a ticket identifier. */
export function parseErgonTicketId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();

  if (!TICKET_ID_EXACT.test(trimmed) || trimmed.length > 32) return null;

  return trimmed.toUpperCase();
}

const SPOKEN_TICKET_ID = /^([A-Za-z][A-Za-z0-9]*?)[\s_–-]*(\d+)$/;

/**
 * Ticket id as a person types or says it: `COA 1043`, `coa1043`, `COA-1043`. Only for input
 * already known to name a ticket; prose detection stays strict.
 */
export function normalizeErgonTicketId(raw: string): string | null {
  const match = SPOKEN_TICKET_ID.exec(raw.trim());

  return parseErgonTicketId(match ? `${match[1]}-${match[2]}` : raw);
}

/**
 * Ticket id from a link to an Ergon issue: `<workspace>/issue/COA-902`, or the relative
 * `/issue/COA-902` Ergon's own tools return. Null for every other address, including a
 * ticket-looking path on another site.
 */
export function parseErgonIssueUrl(href: unknown): string | null {
  if (typeof href !== "string") return null;

  try {
    const url = new URL(href.trim(), DEFAULT_ERGON_BASE_URL);

    if (url.origin !== DEFAULT_ERGON_BASE_URL) return null;

    return parseErgonTicketId(/^\/issue\/([^/]+)\/?$/.exec(url.pathname)?.[1]);
  } catch {
    return null;
  }
}

export type TicketTextSegment = { kind: "text"; value: string } | { kind: "ticket"; id: string };

/** Split prose into plain text and ticket ids. Does not look inside code or URLs. */
export function splitErgonTicketMentions(text: string): TicketTextSegment[] {
  if (!text) return [];

  const segments: TicketTextSegment[] = [];
  let last = 0;

  TICKET_ID.lastIndex = 0;

  for (const match of text.matchAll(TICKET_ID)) {
    const id = parseErgonTicketId(match[1]);
    const index = match.index ?? 0;

    if (!id || NON_TICKET_PREFIX.test(id)) continue;
    if (index && /[/@#=?&-]/.test(text[index - 1])) continue;
    if (index > last) segments.push({ kind: "text", value: text.slice(last, index) });
    segments.push({ kind: "ticket", id });
    last = index + match[0].length;
  }

  if (last < text.length) segments.push({ kind: "text", value: text.slice(last) });
  if (segments.length === 0) segments.push({ kind: "text", value: text });

  return segments;
}

const GITHUB_PULL =
  /\bhttps?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\b/gi;

export type GithubPullRef = {
  owner: string;
  repo: string;
  number: number;
  /** Safe, reconstructed URL — never the raw matched string. */
  url: string;
};

/** Collect unique GitHub pull references from untrusted issue text. */
export function extractGithubPullRefs(...blobs: Array<string | null | undefined>): GithubPullRef[] {
  const seen = new Set<string>();
  const refs: GithubPullRef[] = [];

  for (const blob of blobs) {
    if (!blob) continue;
    GITHUB_PULL.lastIndex = 0;

    for (const match of blob.matchAll(GITHUB_PULL)) {
      const owner = match[1];
      const repo = match[2];
      const number = Number(match[3]);

      if (!owner || !repo || !Number.isInteger(number) || number < 1) continue;
      if (owner === "." || owner === ".." || repo === "." || repo === "..") continue;

      const key = `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`;

      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({
        owner,
        repo,
        number,
        url: `https://github.com/${owner}/${repo}/pull/${number}`,
      });
    }
  }

  return refs;
}
