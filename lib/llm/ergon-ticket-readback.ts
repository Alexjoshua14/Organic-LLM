/**
 * Read-back for connected Ergon writes (COA-650). The ticket or comment is fetched again through
 * the same user's connection and compared with what was sent. A field that cannot be compared
 * (`assignee: "me"`, a key Ergon does not return) counts as unconfirmed.
 */
import { confirmWrite, pendingReceipt, ReadBackDenied, type WriteReceipt } from "./write-receipts";

type Rec = Record<string, unknown>;
type ReadIssue = (id: string, includeComments: boolean) => Promise<unknown>;

const DENIED = /unauthor|forbidden|\b40[13]\b|not configured|permission/i;
const NOT_FOUND = /not found|does not exist|no issue/i;

function record(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
}

/** Every name a reference can go by: the string itself, or an object's identifying fields. */
function names(...values: unknown[]): string[] {
  return values.flatMap((value) => {
    if (typeof value === "string") return [value.trim().toLowerCase()];
    const ref = record(value);

    return ref ? names(ref.identifier, ref.id, ref.name, ref.slug, ref.title, ref.type) : [];
  });
}

/** Response keys that may carry an input field, for fields Ergon could name differently. */
const ALIASES: Record<string, string[]> = {
  state: ["state", "status", "statusType"],
  parentId: ["parentId", "parent"],
  estMinutes: ["estMinutes", "estimate"],
};

function matches(issue: Rec, field: string, expected: unknown): boolean {
  const found = (ALIASES[field] ?? [field]).map((key) => issue[key]);

  // A cleared field has no value under any of its names.
  if (expected === null) return found.every((value) => value == null || value === "");

  switch (field) {
    case "title":
    case "description":
      return normalize(issue[field]) === normalize(expected);
    case "priority":
      return (record(issue.priority)?.value ?? issue.priority) === expected;
    case "estMinutes":
      return found.includes(expected);
    case "dueDate":
      return text(issue.dueDate)?.slice(0, 10) === expected;
    case "plannedAt": {
      const actual = text(issue.plannedAt);

      if (!actual || typeof expected !== "string") return false;

      return expected.length === 10
        ? actual.slice(0, 10) === expected
        : Date.parse(actual) === Date.parse(expected);
    }
    case "addLabels": {
      const labels = Array.isArray(issue.labels) ? names(...issue.labels) : [];

      return (expected as string[]).every((label) => labels.includes(label.trim().toLowerCase()));
    }
    default:
      return (
        typeof expected === "string" && names(...found).includes(expected.trim().toLowerCase())
      );
  }
}

async function readIssue(read: ReadIssue, id: string, includeComments: boolean) {
  const result = record(await read(id, includeComments));
  const error = result && "error" in result ? String(result.error) : null;

  if (error) {
    if (DENIED.test(error)) throw new ReadBackDenied();
    if (NOT_FOUND.test(error)) return null;
    throw new Error("Ergon read-back failed");
  }

  // Never compare against a different ticket than the one asked for.
  return result && names(result.identifier, result.id).includes(id.trim().toLowerCase())
    ? result
    : null;
}

/** Confirm a `save_issue` result. `sent` is the payload, with cleared fields as null. */
export async function confirmErgonIssue(
  read: ReadIssue,
  sent: Rec,
  saved: unknown
): Promise<WriteReceipt> {
  const result = record(saved);
  const id = text(sent.id) ?? text(result?.identifier) ?? text(result?.id);

  if (!id) return pendingReceipt("ergon", null, "missing");

  return confirmWrite({
    store: "ergon",
    id,
    read: () => readIssue(read, id, false),
    mismatched: (issue) =>
      Object.entries(sent)
        .filter(([field, value]) => field !== "id" && value !== undefined)
        .filter(([field, value]) => !matches(issue, field, value))
        .map(([field]) => field),
    timestamp: (issue) => issue.updatedAt ?? issue.createdAt,
  });
}

/** Confirm a `save_comment` result: the comment Ergon named is on that ticket with that body. */
export async function confirmErgonComment(
  read: ReadIssue,
  sent: { issueId: string; body: string },
  saved: unknown
): Promise<WriteReceipt> {
  const id = text(record(saved)?.id);

  if (!id) return pendingReceipt("ergon", null, "missing");

  return confirmWrite({
    store: "ergon",
    id,
    read: async () => {
      const issue = await readIssue(read, sent.issueId, true);
      const comments = Array.isArray(issue?.comments) ? issue.comments : [];

      return comments.map(record).find((comment) => comment?.id === id) ?? null;
    },
    mismatched: (comment) => (normalize(comment.body) === normalize(sent.body) ? [] : ["body"]),
    timestamp: (comment) => comment.createdAt,
  });
}
