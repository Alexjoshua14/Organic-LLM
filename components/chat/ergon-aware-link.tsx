import type { ComponentPropsWithoutRef, ReactNode } from "react";
import type { ExtraProps } from "react-markdown";

import { Children, isValidElement } from "react";

import { ErgonTicketPill } from "@/components/chat/ergon-ticket-pill";
import { parseErgonIssueUrl, splitErgonTicketMentions } from "@/lib/chat/ergon-ticket-id";

function plainText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? plainText(child.props.children)
        : String(child)
    )
    .join("");
}

/**
 * A link in model-written content. Links to Ergon issues become the ticket pill, which opens the
 * issue in the app; every other link is a normal anchor. The address decides which issue opens,
 * never the label, and any words in the label beyond the ticket id stay beside the pill.
 */
export function ErgonAwareLink({ href, children, ...props }: ComponentPropsWithoutRef<"a">) {
  const ticketId = parseErgonIssueUrl(href);

  if (!ticketId) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  }

  const pill = <ErgonTicketPill id={ticketId} />;
  const label = plainText(children).trim();
  const segments = splitErgonTicketMentions(label);
  const mention = segments.findIndex((part) => part.kind === "ticket" && part.id === ticketId);

  if (mention >= 0) {
    const words = (parts: typeof segments) =>
      parts.map((part) => (part.kind === "ticket" ? part.id : part.value)).join("");

    return (
      <>
        {words(segments.slice(0, mention))}
        {pill}
        {words(segments.slice(mention + 1))}
      </>
    );
  }

  // A bare address, or a label that is only a different id, adds nothing to the pill.
  if (!label || parseErgonIssueUrl(label) || segments.every((part) => part.kind === "ticket")) {
    return pill;
  }

  return (
    <>
      {label} {pill}
    </>
  );
}

/** react-markdown overrides for surfaces that only need their links handled. */
export const ergonLinkComponents = {
  a: ({ node: _node, ...props }: ComponentPropsWithoutRef<"a"> & ExtraProps) => (
    <ErgonAwareLink {...props} />
  ),
};
