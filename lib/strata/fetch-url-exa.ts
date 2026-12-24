import { assertSafePublicHttpsUrl } from "@/lib/security/external-content/safe-url";
import { fetchExternalContent } from "@/lib/security/external-content/fetch-external-content";
import {
  normalizeWhitespace,
  stripControlAndZeroWidth,
} from "@/lib/security/external-content/extract-text";
import { STRATA_TEXT_SOURCE_BODY_MAX } from "@/lib/schemas/strata";

const PREVIEW_MAX = 8000;
// The page limit also counts each source's heading (a title of up to 512 characters and its
// label), so a cut page has to leave room for one or it could never be added.
const COMMIT_MAX = STRATA_TEXT_SOURCE_BODY_MAX - 1_000;

export type FetchUrlExaResult =
  | { ok: true; text: string; titleHint: string; truncated: boolean }
  | { ok: false; error: string };

function titleHintFromUrl(href: string, hostname: string): string {
  let titleHint = hostname;

  try {
    const p = new URL(href).pathname;

    if (p && p !== "/") {
      const seg = p.split("/").filter(Boolean).pop();

      if (seg) titleHint = `${hostname} — ${decodeURIComponent(seg).slice(0, 80)}`;
    }
  } catch {
    /* keep hostname */
  }

  return titleHint;
}

/**
 * Fetches page text via Exa contents API only (no origin fetch / SSRF from our servers).
 */
export async function fetchUrlTextViaExa(
  rawUrl: string,
  opts: { maxChars: number }
): Promise<FetchUrlExaResult> {
  const safe = assertSafePublicHttpsUrl(rawUrl);

  if (!safe.ok) {
    return { ok: false, error: safe.reason };
  }

  const result = await fetchExternalContent({
    url: safe.href,
    options: { mode: "exa-only", maxChars: opts.maxChars, initiatedBy: "user" },
  });

  if (!result.ok) {
    return {
      ok: false,
      error:
        result.code === "empty_content"
          ? "Couldn’t extract text from this page. Try pasting the text instead."
          : result.reason,
    };
  }

  return {
    ok: true,
    text: result.text,
    titleHint:
      // Shown as plain text, so markup in a title ("The <script> element") is left as written.
      stripControlAndZeroWidth(normalizeWhitespace(result.title ?? "")).slice(0, 512) ||
      titleHintFromUrl(safe.href, safe.hostname),
    truncated: result.truncated,
  };
}

export async function fetchUrlPreviewViaExa(rawUrl: string): Promise<FetchUrlExaResult> {
  return fetchUrlTextViaExa(rawUrl, { maxChars: PREVIEW_MAX });
}

export async function fetchUrlCommitViaExa(rawUrl: string): Promise<FetchUrlExaResult> {
  return fetchUrlTextViaExa(rawUrl, { maxChars: COMMIT_MAX });
}
