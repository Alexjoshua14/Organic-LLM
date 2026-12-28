import { z } from "zod";

import { ErgonTicketId, TrackedErgonTicketSchema } from "./ergon-tracking";

import { sanitizeUntrustedText } from "@/lib/security/external-content/untrusted";

export const StageTicketSchema = TrackedErgonTicketSchema.extend({
  statusType: z.string().optional(),
  project: z.string().optional(),
  labels: z.array(z.string()).default([]),
  priority: z.string().optional(),
  assignee: z.string().optional(),
  dueDate: z.string().optional(),
  updatedAt: z.string().optional(),
  overview: z.string().optional(),
  pulls: z
    .array(z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/))
    .default([]),
});
export type StageTicket = z.infer<typeof StageTicketSchema>;

function field(value: unknown, limit = 120): string | undefined {
  if (typeof value === "object" && value && "name" in value) value = value.name;

  return typeof value === "string"
    ? sanitizeUntrustedText(value, limit).trim() || undefined
    : undefined;
}

/** Keep only display fields. The connector owns the issue URL, never the generated card. */
export function stageTicket(value: unknown, origin: string): StageTicket | null {
  const raw = z.record(z.string(), z.unknown()).safeParse(value);

  if (!raw.success) return null;
  const issue = raw.data;
  const id = ErgonTicketId.safeParse(issue.id);
  const title = field(issue.title, 250);
  const status = field(issue.status, 100);

  if (!id.success || !title || !status) return null;

  const pulls = new Set<string>();
  const description = field(issue.description ?? issue.overview ?? issue.body, 1200);
  const links = [issue.attachments, issue.links, issue.pullRequests].flatMap((list) =>
    Array.isArray(list) ? list : []
  );

  for (const link of [field(issue.description, 120_000) ?? description, ...links]) {
    const url =
      typeof link === "string" ? link : field(link?.url ?? link?.href ?? link?.htmlUrl, 2048);

    for (const match of url?.matchAll(
      /\bhttps:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\b/g
    ) ?? []) {
      if (![match[1], match[2]].some((part) => /^\.+$/.test(part))) pulls.add(match[0]);
    }
  }
  const priority =
    typeof issue.priority === "number"
      ? [undefined, "Urgent", "High", "Medium", "Low"][issue.priority]
      : field(issue.priority);
  const due = field(issue.dueDate);
  const updated = field(issue.updatedAt);

  return {
    id: id.data.toUpperCase(),
    title,
    status,
    statusType: field(issue.statusType),
    url: new URL(`/issue/${id.data}`, origin).href,
    project: field(issue.project),
    assignee: field(issue.assignee),
    labels: Array.isArray(issue.labels)
      ? issue.labels.flatMap((label) => field(label) ?? []).slice(0, 12)
      : [],
    priority: priority === "No priority" ? undefined : priority,
    dueDate: due && z.iso.date().safeParse(due).success ? due : undefined,
    updatedAt: updated && Number.isFinite(Date.parse(updated)) ? updated : undefined,
    overview: description,
    pulls: [...pulls].slice(0, 8),
  };
}
