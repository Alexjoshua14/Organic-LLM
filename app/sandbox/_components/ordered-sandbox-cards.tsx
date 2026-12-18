"use client";

import { Fragment, type ReactNode } from "react";

import { useSandboxVisits } from "@/hooks/use-sandbox-visits";
import { orderBySandboxVisits } from "@/lib/sandbox/visits";

export function OrderedSandboxCards({ cards }: { cards: { href: string; content: ReactNode }[] }) {
  const visits = useSandboxVisits(cards.map(({ href }) => href));

  return orderBySandboxVisits(cards, ({ href }) => href, visits).map(({ href, content }) => (
    <Fragment key={href}>{content}</Fragment>
  ));
}
