/**
 * Money and number formatting in one place. Kestrel trades in euro only, so every amount is
 * stored in EUR. All display goes through these functions, so adding a non-euro market later
 * means adding a rate table to toEur and nothing in the pages.
 */
export type Currency = "EUR";

/** Converts an amount to euro. Only EUR exists today; a new currency must add its rate here. */
export function toEur(amount: number, currency: Currency = "EUR"): number {
  if (currency !== "EUR") throw new Error(`No exchange rate for ${currency}`);
  return amount;
}

const fmtCache = new Map<string, Intl.NumberFormat>();
const fmt = (key: string, opts: Intl.NumberFormatOptions) => {
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.NumberFormat("nl-NL", opts));
  return fmtCache.get(key)!;
};

/** Euro in Dutch notation: € 1.234 or, with decimals, € 1.234,56. */
export function eur(amount: number, decimals = 0): string {
  return fmt(`eur${decimals}`, { style: "currency", currency: "EUR", minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    .format(decimals === 0 ? Math.round(amount) : amount)
    .replace(/[\s\u00a0\u202f]/g, "\u00a0"); // never wrap between € and the amount
}

/** Whole or decimal numbers in Dutch notation: 1.234 and 3,5. */
export function num(x: number, maxDecimals = 2): string {
  return fmt(`num${maxDecimals}`, { maximumFractionDigits: maxDecimals }).format(x);
}

/** A share as a percentage in Dutch notation: 0.125 becomes 12,5%. */
export function pct(x: number, decimals = 1): string {
  return `${fmt(`pct${decimals}`, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(x * 100)}%`;
}

/** A number with a fixed number of decimals in Dutch notation: 12.5 with 2 decimals becomes 12,50. */
export function fixed(x: number, decimals = 1): string {
  return fmt(`fix${decimals}`, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(x);
}
