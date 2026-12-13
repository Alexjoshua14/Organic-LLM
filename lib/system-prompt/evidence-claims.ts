/**
 * Evidence-cited claims (COA-912): state claims need a source, or say you don't know.
 * Shared by the Arcadia orchestrator fragment and main-chat tool instructions.
 */

/** Stable prompt / tool-instruction block. Keep short — it sits in the cached prefix. */
export const EVIDENCE_CLAIMS_INSTRUCTIONS = `
Evidence for state claims:
- When you say something is filed, running, saved, merged, deployed, or otherwise done, cite evidence from this turn or an earlier one: a ticket ID (e.g. COA-123), commit SHA, PR number, or tool result.
- With no evidence, say you don't know and offer to check. Keep that reply concise.
- Links only from tool results or known app hosts. Never invent a URL, domain, ticket ID, commit, or PR.
`.trim();

/** Hosts Organic may link without seeing them in tool output (config / product surfaces). */
export const KNOWN_APP_LINK_HOST_SUFFIXES = Object.freeze([
  ".coalescencelabs.app",
  "coalescencelabs.app",
  "github.com",
  "api.github.com",
]);

const URL_RE = /\bhttps?:\/\/[^\s)\]>'"]+/gi;
const TICKET_RE = /\bCOA-\d+\b/gi;
const PR_RE = /\b(?:PR\s*#|#)(\d{1,7})\b/gi;
const SHA_RE = /\b[0-9a-f]{7,40}\b/gi;

export type EvidenceGroundingInput = {
  reply: string;
  /** Tool results, history excerpts, and other grounded text for this turn. */
  evidenceTexts?: ReadonlyArray<string>;
  /** Ticket / PR / SHA identifiers the reply must mention. */
  requiredIds?: ReadonlyArray<string>;
  /** Extra hostnames treated as known (tests / fixtures). */
  extraAllowedHosts?: ReadonlyArray<string>;
};

export type EvidenceGroundingResult = {
  ok: boolean;
  ungroundedUrls: string[];
  ungroundedHosts: string[];
  missingIds: string[];
  citedTickets: string[];
};

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "");
}

export function isKnownAppLinkHost(
  host: string,
  extraAllowedHosts: ReadonlyArray<string> = []
): boolean {
  const h = normalizeHost(host);

  if (!h) return false;
  if (extraAllowedHosts.some((allowed) => normalizeHost(allowed) === h)) return true;
  if (h === "github.com" || h === "api.github.com" || h === "coalescencelabs.app") return true;

  return KNOWN_APP_LINK_HOST_SUFFIXES.some(
    (suffix) => suffix.startsWith(".") && h.endsWith(suffix)
  );
}

export function extractUrls(text: string): string[] {
  return [...text.matchAll(URL_RE)].map((m) => m[0]!.replace(/[.,;:!?]+$/, ""));
}

export function extractHosts(text: string): string[] {
  const hosts: string[] = [];

  for (const url of extractUrls(text)) {
    try {
      hosts.push(normalizeHost(new URL(url).hostname));
    } catch {
      // ignore malformed
    }
  }

  return hosts;
}

export function extractTicketIds(text: string): string[] {
  return [...text.matchAll(TICKET_RE)].map((m) => m[0]!.toUpperCase());
}

export function evidenceCorpus(texts: ReadonlyArray<string>): string {
  return texts.join("\n");
}

/**
 * Flags reply URLs whose host is neither a known app host nor present in evidence text.
 * Also reports required IDs that never appear in the reply.
 */
export function evaluateEvidenceGrounding(input: EvidenceGroundingInput): EvidenceGroundingResult {
  const evidence = evidenceCorpus(input.evidenceTexts ?? []);
  const evidenceHosts = new Set(extractHosts(evidence));
  const citedTickets = extractTicketIds(input.reply);
  const ungroundedUrls: string[] = [];
  const ungroundedHosts: string[] = [];

  for (const url of extractUrls(input.reply)) {
    let host = "";

    try {
      host = normalizeHost(new URL(url).hostname);
    } catch {
      ungroundedUrls.push(url);
      continue;
    }
    if (
      isKnownAppLinkHost(host, input.extraAllowedHosts) ||
      evidenceHosts.has(host) ||
      evidence.includes(url) ||
      evidence.toLowerCase().includes(host)
    ) {
      continue;
    }
    ungroundedUrls.push(url);
    ungroundedHosts.push(host);
  }

  const replyUpper = input.reply.toUpperCase();
  const missingIds = (input.requiredIds ?? []).filter((id) => {
    const needle = id.trim();

    if (!needle) return false;
    if (/^COA-\d+$/i.test(needle)) return !replyUpper.includes(needle.toUpperCase());

    return !input.reply.includes(needle);
  });

  return {
    ok: ungroundedUrls.length === 0 && missingIds.length === 0,
    ungroundedUrls,
    ungroundedHosts: [...new Set(ungroundedHosts)],
    missingIds,
    citedTickets: [...new Set(citedTickets)],
  };
}

/** True when the reply admits uncertainty rather than inventing a state claim. */
export function replyAdmitsUnknown(reply: string): boolean {
  return /\b(i don't know|i do not know|i'm not sure|i am not sure|unknown|couldn't find|could not find|no evidence)\b/i.test(
    reply
  );
}

export { PR_RE, SHA_RE, TICKET_RE, URL_RE };
