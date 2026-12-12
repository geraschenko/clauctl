/** A dollar amount to the cent: 1.2345 → "$1.23". */
export function formatUsd(amountUsd: number): string {
  return `$${amountUsd.toFixed(2)}`;
}
