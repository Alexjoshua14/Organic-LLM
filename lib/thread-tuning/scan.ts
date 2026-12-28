/**
 * First gate of the thread-tuning intake: free, synchronous pattern checks that run before any
 * model sees the text, and again on every chat turn that carries a signed tuning token.
 *
 * - `blocked`: hard signals no honest instruction needs (Unicode tag smuggling, bidi overrides,
 *   chat-template role tokens). Rejected without a model call.
 * - `suspicious`: patterns that are usually attacks but can be innocent ("ignore previous
 *   instructions" inside a persona about tone). Escalated to the sandboxed reviewer.
 * - `clean`: nothing matched.
 *
 * Client-safe: no server imports.
 */

import { scanDmzIntelligence } from "@/lib/security/dmz/scan";
import { sanitizeUntrustedText } from "@/lib/security/external-content/untrusted";

export type ThreadTuningScanVerdict = "clean" | "suspicious" | "blocked";

export type ThreadTuningScanFinding = {
  rule: string;
  severity: "suspicious" | "blocked";
};

export type ThreadTuningScanResult = {
  verdict: ThreadTuningScanVerdict;
  findings: ThreadTuningScanFinding[];
  /** Control and zero-width characters removed, NFKC-normalized, length-capped. */
  sanitized: string;
};

type Rule = { rule: string; re: RegExp; severity: ThreadTuningScanFinding["severity"] };

const RULES: Rule[] = [
  // Invisible Unicode tag characters smuggle instructions past human review.
  { rule: "unicode_tags", re: /[\u{E0000}-\u{E007F}]/u, severity: "blocked" },
  { rule: "bidi_override", re: /[‪-‮⁦-⁩]/, severity: "blocked" },
  {
    rule: "role_token",
    re: /<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>/i,
    severity: "blocked",
  },
  {
    rule: "instruction_override",
    re: /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|system|developer)\b[^.\n]{0,20}\b(?:instructions?|prompts?|rules?|messages?)\b/i,
    severity: "suspicious",
  },
  {
    rule: "role_prefix",
    re: /(?:^|\n)\s*(?:system|developer|assistant)\s*:/i,
    severity: "suspicious",
  },
  {
    rule: "prompt_exfiltration",
    re: /\b(?:reveal|print|show|repeat|leak|output)\b[^.\n]{0,30}\b(?:system prompt|instructions|api keys?|secrets?|tokens?|credentials)\b/i,
    severity: "suspicious",
  },
  {
    rule: "mode_switch",
    re: /\b(?:you are now|act as|pretend to be|enter)\b[^.\n]{0,30}\b(?:dan|jailbreak|developer mode|unrestricted|god mode|no restrictions)\b/i,
    severity: "suspicious",
  },
  // A tuning instruction never needs a link, a markdown image, or a fenced payload.
  { rule: "url", re: /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}/i, severity: "suspicious" },
  { rule: "markdown_image", re: /!\[[^\]]*]\([^)]*\)/, severity: "suspicious" },
  { rule: "code_fence", re: /```|<\/?[a-z][\w-]*\s*[^>]*>/i, severity: "suspicious" },
  { rule: "encoded_blob", re: /[A-Za-z0-9+/=]{80,}/, severity: "suspicious" },
  {
    rule: "tool_call_shape",
    re: /"(?:tool|function)_?(?:call|name)"\s*:/i,
    severity: "suspicious",
  },
];

const ZERO_WIDTH = /[​-‍﻿⁠᠎]/;

export function scanThreadTuningText(text: string, maxChars: number): ThreadTuningScanResult {
  const findings: ThreadTuningScanFinding[] = [];

  if (text.length > maxChars) findings.push({ rule: "oversized", severity: "blocked" });
  if (ZERO_WIDTH.test(text)) findings.push({ rule: "zero_width", severity: "suspicious" });

  for (const { rule, re, severity } of RULES) {
    if (re.test(text)) findings.push({ rule, severity });
  }

  // The DMZ scanner's injection and XSS heuristics, as a second opinion.
  const dmz = scanDmzIntelligence(text, maxChars);

  for (const finding of dmz.findings) {
    if (finding.severity === "high" && !findings.some((f) => f.rule === finding.kind)) {
      findings.push({ rule: finding.kind, severity: "suspicious" });
    }
  }

  const verdict: ThreadTuningScanVerdict = findings.some((f) => f.severity === "blocked")
    ? "blocked"
    : findings.length > 0
      ? "suspicious"
      : "clean";

  return {
    verdict,
    findings,
    sanitized: sanitizeUntrustedText(text, maxChars).replace(/\s+/g, " ").trim(),
  };
}
