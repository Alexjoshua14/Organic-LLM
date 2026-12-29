/** Client-safe shapes for the Ergon ticket quick-view API. */

export type TicketQuickViewPull = {
  owner: string;
  repo: string;
  number: number;
  url: string;
  verified: boolean;
  title?: string;
  state?: string;
  draft?: boolean;
};

export type TicketQuickViewIssue = {
  id: string;
  title: string;
  status: string | null;
  overview: string | null;
  project: string | null;
  assignee: string | null;
  priority: string | null;
  dueDate: string | null;
  labels: string[];
  openUrl: string;
};

export type TicketQuickViewResult =
  | { ok: true; issue: TicketQuickViewIssue; pullRequests: TicketQuickViewPull[] }
  | {
      ok: false;
      code:
        | "invalid"
        | "unauthorized"
        | "disconnected"
        | "denied"
        | "not_found"
        | "rate_limited"
        | "error";
      message: string;
    };
