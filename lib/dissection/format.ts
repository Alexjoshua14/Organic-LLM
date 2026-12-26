/** Number formatting for the dissection card. Client-safe. */

export function formatTokens(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value >= 100_000) return `${Math.round(value / 1000)}k`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}k`;

  return value.toLocaleString("en-US");
}

/**
 * Compact USD for non-official displays. Prefer {@link formatGatewayUsd} for billed totals —
 * those must keep the precision the Gateway reported, not a rounded split.
 */
export function formatUsd(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value === 0) return "$0";
  if (value < 0.0001) return "<$0.0001";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;

  return `$${value.toFixed(2)}`;
}

// Suppress binary addition noise across steps without rounding small nonzero charges to zero.
const gatewayAmount = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 15 });

export function formatGatewayUsd(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value === 0) return "$0";
  if (!Number.isFinite(value) || value < 0) return "—";

  return "$" + gatewayAmount.format(value);
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio == null) return "—";

  return `${Math.round(ratio * 100)}%`;
}
