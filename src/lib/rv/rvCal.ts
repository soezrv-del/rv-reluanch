import { Capacitor } from "@capacitor/core";
/**
 * RvCal loan math, credit bands, formatting, PDF report.
 * ZIP tax + lenders live in sibling modules (re-exported here for the UI).
 */

import type { Lender } from "./lendersCatalog";

export type CreditBand = "fair" | "good" | "very-good" | "excellent";

export type LoanInput = {
  price: number;
  downPayment: number;
  apr: number;
  termMonths: number;
  taxRate: number;
  tradeValue?: number;
  tradePayoff?: number;
  registrationFees?: number;
  fees?: number;
  /** When false, tax on full price (CA/HI/etc.) */
  applyTradeInTaxCredit?: boolean;
};

export type LoanResult = {
  taxableAmount: number;
  taxAmount: number;
  registrationFees: number;
  fees: number;
  tradeValue: number;
  tradePayoff: number;
  equity: number;
  negativeEquity: number;
  amountFinanced: number;
  monthlyPayment: number;
  totalPaid: number;
  totalInterest: number;
  downPayment: number;
  price: number;
  termMonths: number;
  apr: number;
  paymentToIncome: (monthlyIncome: number) => number | null;
};

export type OwnershipInput = {
  price: number;
  years: number;
  annualMiles?: number;
  mpg?: number;
  fuelPerGal?: number;
  insuranceAnnual?: number;
  maintenanceAnnual?: number;
  storageAnnual?: number;
  residualPct?: number;
};

export type OwnershipResult = {
  years: number;
  fuel: number;
  insurance: number;
  maintenance: number;
  storage: number;
  depreciation: number;
  total: number;
  perYear: number;
  residualValue: number;
};

export function clampNumber(n: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function monthlyPayment(
  principal: number,
  aprPercent: number,
  termMonths: number,
): number {
  const P = clampNumber(principal);
  const n = Math.max(1, Math.round(termMonths));
  if (P <= 0) return 0;
  const r = clampNumber(aprPercent) / 100 / 12;
  if (r === 0) return P / n;
  const pow = Math.pow(1 + r, n);
  return (P * r * pow) / (pow - 1);
}

export function computeLoan(input: LoanInput): LoanResult {
  const price = clampNumber(input.price);
  const tradeValue = clampNumber(input.tradeValue ?? 0);
  const tradePayoff = clampNumber(input.tradePayoff ?? 0);
  const registrationFees = clampNumber(input.registrationFees ?? 0);
  const fees = clampNumber(input.fees ?? 0);
  const down = clampNumber(input.downPayment, 0, price * 2);
  const taxRate = clampNumber(input.taxRate, 0, 25);
  const termMonths = Math.max(1, Math.round(input.termMonths));
  const apr = clampNumber(input.apr, 0, 40);

  const equity = tradeValue - tradePayoff;
  const negativeEquity = equity < 0 ? Math.abs(equity) : 0;

  const tradeCredit =
    input.applyTradeInTaxCredit === false ? 0 : tradeValue;
  const taxableAmount = Math.max(0, price - tradeCredit);
  const taxAmount = Math.round((taxableAmount * taxRate) / 100);

  const gross = price + taxAmount + registrationFees + fees - equity;
  const amountFinanced = Math.max(0, gross - down);

  const payment = monthlyPayment(amountFinanced, apr, termMonths);
  const totalPaid = payment * termMonths;
  const totalInterest = Math.max(0, totalPaid - amountFinanced);

  return {
    taxableAmount,
    taxAmount,
    registrationFees,
    fees,
    tradeValue,
    tradePayoff,
    equity,
    negativeEquity,
    amountFinanced,
    monthlyPayment: payment,
    totalPaid,
    totalInterest,
    downPayment: down,
    price,
    termMonths,
    apr,
    paymentToIncome: (monthlyIncome: number) => {
      const inc = clampNumber(monthlyIncome);
      if (inc <= 0 || payment <= 0) return null;
      return (payment / inc) * 100;
    },
  };
}

export function paymentAtDownPct(
  price: number,
  downPct: number,
  opts: Omit<LoanInput, "price" | "downPayment">,
): { down: number; monthly: number; loan: LoanResult } {
  const down = (clampNumber(price) * clampNumber(downPct, 0, 100)) / 100;
  const loan = computeLoan({ price, downPayment: down, ...opts });
  return { down, monthly: loan.monthlyPayment, loan };
}

/**
 * Invert monthly payment → principal (amount financed).
 */
export function principalFromPayment(
  monthly: number,
  aprPercent: number,
  termMonths: number,
): number {
  const M = clampNumber(monthly);
  const n = Math.max(1, Math.round(termMonths));
  if (M <= 0) return 0;
  const r = clampNumber(aprPercent) / 100 / 12;
  if (r === 0) return M * n;
  const pow = Math.pow(1 + r, n);
  return (M * (pow - 1)) / (r * pow);
}

/**
 * Reverse solve: desired monthly payment → purchase price, given
 * down %, APR, term, tax, trade, fees (same stack as computeLoan).
 */
export function priceForTargetPayment(
  targetMonthly: number,
  downPct: number,
  opts: Omit<LoanInput, "price" | "downPayment">,
): number {
  const target = clampNumber(targetMonthly);
  if (target <= 0) return 0;

  const AF = principalFromPayment(target, opts.apr, opts.termMonths);
  const t = clampNumber(opts.taxRate, 0, 25) / 100;
  const d = clampNumber(downPct, 0, 100) / 100;
  const tradeValue = clampNumber(opts.tradeValue ?? 0);
  const tradePayoff = clampNumber(opts.tradePayoff ?? 0);
  const registrationFees = clampNumber(opts.registrationFees ?? 0);
  const fees = clampNumber(opts.fees ?? 0);
  const equity = tradeValue - tradePayoff;
  const tradeCredit =
    opts.applyTradeInTaxCredit === false ? 0 : tradeValue;

  // AF = price*(1 + t - d) - tradeCredit*t + reg + fees - equity
  // price = (AF + tradeCredit*t - reg - fees + equity) / (1 + t - d)
  const denom = 1 + t - d;
  if (denom <= 0.01) return 0;

  const price =
    (AF + tradeCredit * t - registrationFees - fees + equity) / denom;

  if (!Number.isFinite(price) || price < 0) return 0;
  return Math.round(Math.min(5_000_000, Math.max(0, price)));
}

export function amortize(
  principal: number,
  aprPercent: number,
  termMonths: number,
  maxRows = 24,
): { month: number; payment: number; principal: number; interest: number; balance: number }[] {
  const n = Math.max(1, Math.round(termMonths));
  const pay = monthlyPayment(principal, aprPercent, n);
  const r = clampNumber(aprPercent) / 100 / 12;
  let bal = clampNumber(principal);
  const rows: {
    month: number;
    payment: number;
    principal: number;
    interest: number;
    balance: number;
  }[] = [];
  for (let m = 1; m <= n && rows.length < maxRows; m++) {
    const interest = bal * r;
    const prin = Math.min(bal, pay - interest);
    bal = Math.max(0, bal - prin);
    rows.push({
      month: m,
      payment: pay,
      principal: prin,
      interest,
      balance: bal,
    });
  }
  return rows;
}

/**
 * Reverse solve: desired amount financed → purchase price, given
 * down %, tax, trade, fees (same stack as computeLoan).
 */
export function priceForTargetAmountFinanced(
  targetAmountFinanced: number,
  downPct: number,
  opts: Omit<LoanInput, "price" | "downPayment">,
): number {
  const AF = clampNumber(targetAmountFinanced);
  if (AF <= 0) return 0;

  const t = clampNumber(opts.taxRate, 0, 25) / 100;
  const d = clampNumber(downPct, 0, 100) / 100;
  const tradeValue = clampNumber(opts.tradeValue ?? 0);
  const tradePayoff = clampNumber(opts.tradePayoff ?? 0);
  const registrationFees = clampNumber(opts.registrationFees ?? 0);
  const fees = clampNumber(opts.fees ?? 0);
  const equity = tradeValue - tradePayoff;
  const tradeCredit =
    opts.applyTradeInTaxCredit === false ? 0 : tradeValue;

  // AF = price*(1 + t - d) - tradeCredit*t + reg + fees - equity
  // price = (AF + tradeCredit*t - reg - fees + equity) / (1 + t - d)
  const denom = 1 + t - d;
  if (denom <= 0.01) return 0;

  const price =
    (AF + tradeCredit * t - registrationFees - fees + equity) / denom;

  if (!Number.isFinite(price) || price < 0) return 0;
  return Math.round(Math.min(5_000_000, Math.max(0, price)));
}

export function residualCurve(price: number, years: number, residualPct = 45): number {
  const p = clampNumber(price);
  const y = Math.max(0, years);
  // Straight-line-ish residual toward residualPct of MSRP over 10 years
  const target = p * (clampNumber(residualPct, 0, 100) / 100);
  const t = Math.min(1, y / 10);
  return Math.round(p + (target - p) * t);
}

export function computeOwnership(input: OwnershipInput): OwnershipResult {
  const years = Math.max(1, input.years);
  const price = clampNumber(input.price);
  const annualMiles = input.annualMiles ?? 8000;
  const mpg = Math.max(1, input.mpg ?? 8);
  const fuelPerGal = input.fuelPerGal ?? 4.25;
  const insuranceAnnual = input.insuranceAnnual ?? 1800;
  const maintenanceAnnual = input.maintenanceAnnual ?? 1200;
  const storageAnnual = input.storageAnnual ?? 0;
  const residualPct = input.residualPct ?? 45;

  const fuel = (annualMiles / mpg) * fuelPerGal * years;
  const insurance = insuranceAnnual * years;
  const maintenance = maintenanceAnnual * years;
  const storage = storageAnnual * years;
  const residualValue = residualCurve(price, years, residualPct);
  const depreciation = Math.max(0, price - residualValue);
  const total = fuel + insurance + maintenance + storage + depreciation;
  return {
    years,
    fuel,
    insurance,
    maintenance,
    storage,
    depreciation,
    total,
    perYear: total / years,
    residualValue,
  };
}

export function aprForCredit(band: CreditBand, termMonths: number): number {
  const base: Record<CreditBand, number> = {
    fair: 12.99, // 600–650
    good: 10.49, // 650–700
    "very-good": 8.49, // 700–750
    excellent: 6.99, // 800–850
  };
  let apr = base[band];
  if (termMonths > 180) apr += 0.5;
  else if (termMonths > 120) apr += 0.25;
  else if (termMonths <= 84) apr -= 0.15;
  return Math.round(apr * 100) / 100;
}

export function creditLabel(band: CreditBand): string {
  switch (band) {
    case "fair":
      return "600–650";
    case "good":
      return "650–700";
    case "very-good":
      return "700–750";
    case "excellent":
      return "800–850";
  }
}

export function creditHint(band: CreditBand): string {
  switch (band) {
    case "fair":
      return "600–650 · Highest rates · many RV lenders limited; large coaches often need more down or a co-buyer";
    case "good":
      return "650–700 · Higher rates · mid-size loans possible; 15–20%+ down helps big tickets";
    case "very-good":
      return "700–750 · Competitive rates · most specialty RV lenders will work the deal";
    case "excellent":
      return "800–850 · Best rates · strongest approval odds on six-figure motorhomes";
  }
}

/** Score ranges for the credit roll picker (FICO-style RV financing bands) */
export const CREDIT_BANDS: { id: CreditBand; range: string; label: string }[] =
  [
    { id: "fair", range: "600–650", label: "600–650" },
    { id: "good", range: "650–700", label: "650–700" },
    { id: "very-good", range: "700–750", label: "700–750" },
    { id: "excellent", range: "800–850", label: "800–850" },
  ];

export const TERM_PRESETS = [
  { label: "7 yr", months: 84, years: 7 },
  { label: "10 yr", months: 120, years: 10 },
  { label: "12 yr", months: 144, years: 12 },
  { label: "15 yr", months: 180, years: 15 },
  { label: "20 yr", months: 240, years: 20 },
] as const;

/** Down payment % — 0 first, then 10 / 15 / 20 / 30 */
export const DOWN_PRESETS = [0, 10, 15, 20, 30] as const;

/** APR roll steps for the drum picker (manual override) */
export const APR_PRESETS: number[] = (() => {
  const out: number[] = [];
  for (let a = 5; a <= 13.01; a += 0.25) {
    out.push(Math.round(a * 100) / 100);
  }
  return out;
})();

export const PRICE_CHIPS = [
  10000, 50000, 100000, 150000, 200000, 250000, 300000, 350000, 400000, 500000,
] as const;

export {
  lookupTaxByZip,
  formatZipTaxLabel,
  formatZipInput,
  validateUsZip,
  givesTradeInTaxCredit,
  TRADE_IN_TAX_CREDIT_STATES,
  NO_TRADE_IN_TAX_CREDIT_STATES,
  type ZipTaxInfo,
  type ZipValidation,
  type ZipValidationStatus,
} from "./zipTax";

export type StateTaxInfo = {
  state: string;
  abbr: string;
  taxRate: number;
  registrationFees: number;
};

/** @deprecated Prefer GET /api/lenders — offline fallback */
export { LENDERS_CATALOG as LENDERS } from "./lendersCatalog";

export function lenderApr(lender: Lender, band: CreditBand): number {
  const t =
    band === "excellent"
      ? 0
      : band === "very-good"
        ? 0.28
        : band === "good"
          ? 0.55
          : 0.85;
  return (
    Math.round((lender.aprLow + (lender.aprHigh - lender.aprLow) * t) * 100) /
    100
  );
}

export function lenderMonthly(
  lender: Lender,
  amountFinanced: number,
  termMonths: number,
  band: CreditBand,
): number | null {
  if (amountFinanced < lender.minLoan) return null;
  const term = Math.min(lender.termMax, Math.max(lender.termMin, termMonths));
  return monthlyPayment(amountFinanced, lenderApr(lender, band), term);
}

export function formatMoney(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

export function formatPct(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)}%`;
}

export function defaultAprForTerm(termMonths: number): number {
  if (termMonths <= 60) return 6.99;
  if (termMonths <= 120) return 7.49;
  if (termMonths <= 180) return 7.99;
  return 8.49;
}

export type ScenarioSnapshot = {
  id: string;
  name: string;
  price: number;
  downPct: number;
  apr: number;
  termMonths: number;
  monthly: number;
  createdAt: number;
};

function escapeReportText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildPdfReportHtml(opts: {
  price: number;
  loan: LoanResult;
  downPct: number;
  stateLabel: string;
  credit: string;
  unitLabel?: string | null;
}): string {
  const { price, loan, downPct, stateLabel, credit } = opts;
  const unit = (opts.unitLabel || "").trim();
  // "Enter ZIP for tax" is the calculator's placeholder before a ZIP is typed.
  const place = /enter\s*zip/i.test(stateLabel) ? "" : stateLabel.trim();
  const termYears = loan.termMonths / 12;
  const termLabel = Number.isInteger(termYears)
    ? `${loan.termMonths} months (${termYears} yr)`
    : `${loan.termMonths} months`;
  const downLabel = Number.isInteger(downPct) ? `${downPct}` : downPct.toFixed(1);
  const generated = escapeReportText(
    new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }),
  );
  const meta = [unit, place, credit ? `Credit: ${credit}` : "", generated]
    .filter(Boolean)
    .map((s) => escapeReportText(s))
    .join(" &middot; ");

  const row = (label: string, value: string, strong = false) =>
    `<tr class="${strong ? "strong" : ""}"><td>${label}</td><td class="v">${value}</td></tr>`;
  const rows: string[] = [];
  let body: string;
  if (!(price > 0)) {
    body = `<p class="empty">Enter a vehicle price in the calculator to build this payment report.</p>`;
  } else {
    rows.push(row("Vehicle Price", formatMoney(price)));
    if (loan.taxAmount > 0) rows.push(row("Sales Tax", formatMoney(loan.taxAmount)));
    if (loan.registrationFees > 0) rows.push(row("Registration &amp; Fees", formatMoney(loan.registrationFees)));
    if (loan.negativeEquity > 0) rows.push(row("Negative Equity", `+${formatMoney(loan.negativeEquity)}`));
    if (loan.equity > 0) rows.push(row("Trade Equity Applied", `&minus;${formatMoney(loan.equity)}`));
    if (loan.downPayment > 0) rows.push(row(`Down Payment (${downLabel}%)`, `&minus;${formatMoney(loan.downPayment)}`));
    rows.push(row("Amount Financed", formatMoney(loan.amountFinanced), true));
    rows.push(row("Term", termLabel));
    rows.push(row("APR", formatPct(loan.apr)));
    rows.push(row("Est. Monthly", formatMoney(loan.monthlyPayment, 2), true));
    rows.push(row("Total of Payments", formatMoney(loan.totalPaid, 2)));
    rows.push(row("Total Interest", formatMoney(loan.totalInterest, 2), true));

    const eqParts = [formatMoney(price, 0)];
    if (loan.taxAmount > 0) eqParts.push(`+ ${formatMoney(loan.taxAmount, 0)} tax`);
    if (loan.registrationFees > 0) eqParts.push(`+ ${formatMoney(loan.registrationFees, 0)} fees`);
    if (loan.negativeEquity > 0) eqParts.push(`+ ${formatMoney(loan.negativeEquity, 0)} neg. equity`);
    if (loan.equity > 0) eqParts.push(`&minus; ${formatMoney(loan.equity, 0)} trade equity`);
    if (loan.downPayment > 0) eqParts.push(`&minus; ${formatMoney(loan.downPayment, 0)} down`);
    const equation = `${eqParts.join(" ")} = ${formatMoney(loan.amountFinanced, 0)} financed`;

    body = `
  <div class="summary">
    <div class="cell hero"><span class="k">Est. Monthly Payment</span><span class="big">${formatMoney(loan.monthlyPayment, 2)}<small>/mo</small></span></div>
    <div class="cell"><span class="k">Term</span><span class="val">${termLabel}</span></div>
    <div class="cell"><span class="k">APR</span><span class="val">${formatPct(loan.apr)}</span></div>
    <div class="cell"><span class="k">Down</span><span class="val">${downLabel}%</span></div>
  </div>
  <h2>Payment Breakdown</h2>
  <table>${rows.join("")}</table>
  <div class="eq">${equation}</div>
  ${loan.negativeEquity > 0 ? `<p class="note">Negative equity: trade payoff exceeds trade value. That balance is rolled into the amount financed.</p>` : ""}`;
  }

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>RvFOX Payment Report</title>
  <style>
    html,body{background:#fff;color:#000}
    body{font-family:-apple-system,system-ui,"Segoe UI",Helvetica,Arial,sans-serif;margin:0;padding:0 0 28px}
    .hdr{display:flex;justify-content:space-between;align-items:center;background:#1648c8;color:#fff;padding:16px 22px;border-bottom:4px solid #1648c8}
    .brand{font-size:24px;font-weight:800;letter-spacing:.04em}
    .brand span{color:#fff}
    .doctitle{font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#fff}
    .wrap{padding:16px 22px 0;max-width:720px;margin:0 auto}
    .meta{margin:0 0 14px;color:#000;font-size:13px}
    .summary{display:flex;gap:10px;margin:0 0 18px}
    .cell{flex:1;border:1px solid #1648c8;border-radius:8px;padding:10px 12px;background:#f0f5ff}
    .cell.hero{flex:1.6;background:#1648c8;border-color:#1648c8;color:#fff}
    .k{display:block;font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#1648c8}
    .hero .k{color:#fff}
    .big{display:block;font-size:30px;font-weight:800;margin-top:2px}
    .big small{font-size:13px;font-weight:600;margin-left:3px;color:#fff}
    .val{display:block;font-size:16px;font-weight:700;margin-top:4px;color:#000}
    h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#1648c8;border-bottom:2px solid #1648c8;padding-bottom:6px;margin:0 0 4px}
    table{width:100%;border-collapse:collapse;font-size:14px}
    td{padding:8px 6px;border-bottom:1px solid #d9e4fa;color:#000}
    tr:nth-child(even) td{background:#f0f5ff}
    td:first-child{color:#1648c8}
    td.v{text-align:right;font-variant-numeric:tabular-nums}
    tr.strong td{font-weight:800;background:#e8f0fe;color:#000}
    tr.strong td:first-child{color:#000}
    .eq{margin-top:14px;padding:10px 12px;border:1px solid #1648c8;border-radius:8px;font-family:ui-monospace,Menlo,monospace;font-size:12px;color:#000;background:#f0f5ff}
    .note,.empty{color:#000;font-size:13px;margin-top:12px}
    .foot{margin-top:22px;color:#1648c8;font-size:11px}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
  <div class="hdr"><div class="brand">Rv<span>FOX</span></div><div class="doctitle">Payment Report</div></div>
  <div class="wrap">
  <p class="meta">${meta}</p>
  ${body}
  <p class="foot">Estimates only &mdash; not a credit offer. Confirm rates and fees with a dealer or lender.</p>
  </div>
  </body></html>`;
}

const PAYMENT_REPORT_OVERLAY_ID = "rvcal-payment-report-overlay";
const PAYMENT_REPORT_PRINT_ID = "rvcal-payment-report-print";
const PAYMENT_REPORT_PRINT_STYLE_ID = "rvcal-payment-report-print-style";

let paymentReportEscape: ((e: KeyboardEvent) => void) | null = null;

export type PaymentQuoteInput = {
  price: number;
  loan: LoanResult;
  downPct: number;
  stateLabel: string;
  credit: string;
};

/** Plain-text version of the payment breakdown, for Text (SMS), Share, and Copy. */
export function buildPaymentQuoteText(opts: PaymentQuoteInput): string {
  const { price, loan, downPct, stateLabel, credit } = opts;
  const termYears = loan.termMonths / 12;
  const termLabel = Number.isInteger(termYears)
    ? `${loan.termMonths} months (${termYears} yr)`
    : `${loan.termMonths} months`;
  const downLabel = Number.isInteger(downPct) ? `${downPct}` : downPct.toFixed(1);
  const lines = [
    "RvFOX Payment Quote",
    `${stateLabel} - Credit: ${credit}`,
    "",
    `Est. Monthly: ${formatMoney(loan.monthlyPayment, 2)}/mo`,
    `${termLabel} at ${formatPct(loan.apr)} APR, ${downLabel}% down`,
    "",
    `Vehicle Price: ${formatMoney(price)}`,
    `Sales Tax: ${formatMoney(loan.taxAmount)}`,
    `Registration: ${formatMoney(loan.registrationFees)}`,
  ];
  if (loan.negativeEquity > 0) lines.push(`Negative Equity: +${formatMoney(loan.negativeEquity)}`);
  if (loan.equity > 0) lines.push(`Trade Equity Applied: -${formatMoney(loan.equity)}`);
  lines.push(
    `Down Payment: -${formatMoney(loan.downPayment)}`,
    `Amount Financed: ${formatMoney(loan.amountFinanced)}`,
    `Total of Payments: ${formatMoney(loan.totalPaid, 2)}`,
    `Total Interest: ${formatMoney(loan.totalInterest, 2)}`,
    "",
    "Estimates only - not a credit offer. Confirm rates and fees with a dealer or lender.",
  );
  return lines.join("\n");
}

/** Pull readable text out of the report HTML (fallback when no quote text is passed). */
export function paymentReportHtmlToText(html: string): string {
  return html
    .replace(/<!DOCTYPE[^>]*>/i, "")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(p|div|h1|h2|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&middot;/g, "-")
    .replace(/&minus;/g, "-")
    .replace(/&mdash;/g, "-")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((l, i, arr) => (l === "Payment Report" && (arr[i - 1] === "Rv FOX" || arr[i - 1] === "RvFOX") ? "RvFOX Payment Report" : l))
    .filter((l) => l !== "Rv FOX")
    .join("\n");
}

/** sms: link that opens Messages with the quote pre-filled (iOS uses "&body=", others "?body="). */
export function paymentQuoteSmsHref(text: string, userAgent: string): string {
  const iosLike = /iPad|iPhone|iPod/.test(userAgent);
  const sep = iosLike ? "&" : "?";
  return `sms:${sep}body=${encodeURIComponent(text)}`;
}

function isNativeShell(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function isShareAbort(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const name = "name" in e ? String((e as { name: unknown }).name) : "";
  const message = "message" in e ? String((e as { message: unknown }).message) : "";
  return name === "AbortError" || /AbortError|cancel/i.test(message);
}

/**
 * One-page Carfax-style PDF of the payment report (pdf-lib, lazy-loaded).
 * Built from the report HTML so the PDF, print view, and shares match.
 * The iOS share sheet offers Print / Save to Files for PDF files.
 */
export async function buildPaymentQuotePdf(text: string, html?: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle("RvFOX Payment Report");
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = (l: string) =>
    l
      .replace(/[\u2212\u2013\u2014]/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\u00b7/g, "-")
      .replace(/[^\x20-\x7e\xa0-\xff]/g, "-");
  const NAVY = rgb(22 / 255, 72 / 255, 200 / 255); // sapphire #1648C8
  const GOLD = rgb(1, 1, 1); // white text on the sapphire banner
  const INK = rgb(0, 0, 0);
  const MUTED = rgb(22 / 255, 72 / 255, 200 / 255); // labels: sapphire, never gray
  const LINE = rgb(0.85, 0.89, 0.98);
  const STRIPE = rgb(240 / 255, 245 / 255, 255 / 255); // #F0F5FF
  const M = 40;
  const W = 612 - M * 2;

  // Header bar
  page.drawRectangle({ x: 0, y: 792 - 64, width: 612, height: 64, color: NAVY });
  page.drawRectangle({ x: 0, y: 792 - 68, width: 612, height: 4, color: GOLD });
  page.drawText("Rv", { x: M, y: 792 - 42, size: 24, font: bold, color: rgb(1, 1, 1) });
  const rvW = bold.widthOfTextAtSize("Rv", 24);
  page.drawText("FOX", { x: M + rvW, y: 792 - 42, size: 24, font: bold, color: GOLD });
  const dt = "PAYMENT REPORT";
  page.drawText(dt, {
    x: 612 - M - bold.widthOfTextAtSize(dt, 12),
    y: 792 - 38,
    size: 12,
    font: bold,
    color: GOLD,
  });

  const lines = (html ? paymentReportHtmlLines(html) : text.split("\n").map((l) => ({ text: l, value: "" })))
    .map((l) => ({ text: safe(l.text).trim(), value: safe(l.value).trim() }))
    .filter((l) => l.text);
  // Drop the HTML header bar text ("Rv FOX" / "Payment Report"); the PDF draws its own.
  while (lines.length && /^(Rv ?FOX|Payment Report)$/i.test(lines[0].text)) lines.shift();
  let y = 792 - 68 - 26;
  let i = 0;
  // Meta line (unit / state / credit / date)
  if (lines[0] && !lines[0].value && !/^Est\. Monthly Payment/i.test(lines[0].text) && !/^Enter a vehicle price/i.test(lines[0].text)) {
    page.drawText(lines[0].text.slice(0, 120), { x: M, y, size: 10, font, color: MUTED });
    y -= 22;
    i = 1;
  }

  // Summary strip from "Est. Monthly Payment $x" and following summary cells
  const summaryIdx = lines.findIndex((l) => /^Est\. Monthly Payment/i.test(l.text));
  if (summaryIdx >= 0) {
    const monthly = lines[summaryIdx].value || lines[summaryIdx].text.replace(/^Est\. Monthly Payment\s*/i, "");
    const cells = lines.slice(summaryIdx + 1, summaryIdx + 4);
    const h = 62;
    const heroW = W * 0.4;
    page.drawRectangle({ x: M, y: y - h + 14, width: heroW, height: h, color: NAVY });
    page.drawText("EST. MONTHLY PAYMENT", { x: M + 12, y: y, size: 8, font: bold, color: GOLD });
    page.drawText(monthly.replace(/\s*\/mo$/, ""), { x: M + 12, y: y - 28, size: 24, font: bold, color: rgb(1, 1, 1) });
    const cw = (W - heroW - 18) / 3;
    cells.forEach((c, k) => {
      const x = M + heroW + 6 + k * (cw + 6);
      page.drawRectangle({
        x,
        y: y - h + 14,
        width: cw,
        height: h,
        color: rgb(240 / 255, 245 / 255, 255 / 255),
        borderColor: rgb(22 / 255, 72 / 255, 200 / 255),
        borderWidth: 1,
      });
      page.drawText(c.text.toUpperCase().slice(0, 18), { x: x + 10, y, size: 8, font: bold, color: MUTED });
      page.drawText((c.value || "").slice(0, 22), { x: x + 10, y: y - 24, size: 12, font: bold, color: INK });
    });
    y -= h + 14;
    i = summaryIdx + 1 + cells.length;
  }

  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^Payment Breakdown$/i.test(l.text)) {
      page.drawText("PAYMENT BREAKDOWN", { x: M, y, size: 10, font: bold, color: NAVY });
      y -= 6;
      page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 1.5, color: NAVY });
      y -= 18;
      continue;
    }
    const strong = /^(Amount Financed|Est\. Monthly|Total Interest)$/i.test(l.text);
    if (l.value) {
      if (strong) page.drawRectangle({ x: M, y: y - 6, width: W, height: 20, color: STRIPE });
      const f = strong ? bold : font;
      page.drawText(l.text.slice(0, 60), { x: M + 6, y, size: 11, font: f, color: INK });
      const vw = f.widthOfTextAtSize(l.value, 11);
      page.drawText(l.value, { x: M + W - 6 - vw, y, size: 11, font: f, color: INK });
      page.drawLine({ start: { x: M, y: y - 6 }, end: { x: M + W, y: y - 6 }, thickness: 0.5, color: LINE });
      y -= 22;
    } else {
      const foot = /^Estimates only/i.test(l.text);
      page.drawText(l.text.slice(0, 120), { x: M, y, size: foot ? 9 : 10, font, color: MUTED });
      y -= foot ? 16 : 18;
    }
    if (y < 50) break;
  }
  return pdf.save();
}

/** Report HTML -> lines, keeping table label/value pairs apart. */
export function paymentReportHtmlLines(html: string): Array<{ text: string; value: string }> {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  const cleaned = body
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi, "\n[[ROW]]$1\t$2\n")
    .replace(/<span class="k">([\s\S]*?)<\/span>\s*<span class="(?:big|val)">([\s\S]*?)<\/span>/gi, "\n[[ROW]]$1\t$2\n")
    .replace(/<\/(p|div|h1|h2|table)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const dec = (s: string) =>
    s
      .replace(/&nbsp;/g, " ")
      .replace(/&middot;/g, "-")
      .replace(/&minus;/g, "-")
      .replace(/&mdash;/g, "-")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"');
  return cleaned
    .split("\n")
    .map((raw) => {
      const isRow = raw.includes("[[ROW]]");
      const t = dec(raw.replace("[[ROW]]", ""));
      if (isRow) {
        const [a, b = ""] = t.split("\t");
        return { text: a.replace(/\s+/g, " ").trim(), value: b.replace(/\s+/g, " ").trim() };
      }
      return { text: t.replace(/\s+/g, " ").trim(), value: "" };
    })
    .filter((l) => l.text);
}

function removePrintRoot(): void {
  document.getElementById(PAYMENT_REPORT_PRINT_ID)?.remove();
  document.getElementById(PAYMENT_REPORT_PRINT_STYLE_ID)?.remove();
}

/**
 * Print the report from the TOP-LEVEL page, not the iframe.
 * iframe.contentWindow.print() is ignored by iOS Safari / WKWebView.
 *
 * The app shell pins html/body with `position: fixed; inset: 0; overflow: hidden`
 * (and overflow:hidden on #app). iOS Safari prints a fixed, clipped body as a
 * BLANK page, so under @media print html/body/#app are unpinned while a
 * payment-report print root is mounted.
 *
 * The print root is mounted (off-screen, not display:none) for as long as the
 * report overlay is open, and is only removed by closePaymentReport - never on
 * afterprint, which iOS can fire before the preview is rendered.
 */
export function mountPaymentReportPrintRoot(html: string): void {
  if (typeof document === "undefined") return;
  removePrintRoot();
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const styleMatch = html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const root = document.createElement("div");
  root.id = PAYMENT_REPORT_PRINT_ID;
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = bodyMatch ? bodyMatch[1] : html;
  const style = document.createElement("style");
  style.id = PAYMENT_REPORT_PRINT_STYLE_ID;
  const reportCss = styleMatch
    ? styleMatch[1]
        .replace(/@media print\{body\{-webkit-print-color-adjust:exact;print-color-adjust:exact\}\}/g, "")
        .replace(/(^|})\s*(html|body)\s*,?\s*(body)?\s*\{/g, `$1#${PAYMENT_REPORT_PRINT_ID}{`)
    : "";
  const id = `#${PAYMENT_REPORT_PRINT_ID}`;
  style.textContent =
    `${id}{position:fixed;left:-10000px;top:0;width:760px;background:#fff;color:#111}` +
    "@media print{" +
    `html:has(${id}),html:has(${id}) body,html:has(${id}) #root{position:static!important;inset:auto!important;overflow:visible!important;height:auto!important;max-height:none!important;width:auto!important;background:#fff!important;color:#111!important}` +
    `body:has(${id})>*:not(${id}){display:none!important}` +
    `${id}{display:block!important;position:static!important;left:auto!important;top:auto!important;width:auto!important;max-width:none!important;background:#fff!important;color:#111!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}` +
    reportCss +
    "}";
  document.head.append(style);
  document.body.append(root);
}

export function printPaymentReportTopLevel(html: string): void {
  if (!document.getElementById(PAYMENT_REPORT_PRINT_ID)) mountPaymentReportPrintRoot(html);
  window.scrollTo(0, 0);
  window.print();
}

/** Close the in-app payment report (idempotent). */
export function closePaymentReport(): void {
  if (typeof document === "undefined") return;
  if (paymentReportEscape) {
    document.removeEventListener("keydown", paymentReportEscape);
    paymentReportEscape = null;
  }
  document.getElementById(PAYMENT_REPORT_OVERLAY_ID)?.remove();
  removePrintRoot();
}

/**
 * Show the payment breakdown in-app.
 * `window.open` + `document.write` is a no-op in Capacitor / WKWebView
 * and is often blocked in the web preview - do not use that path.
 *
 * Bottom bar: Share (opens Text / Share / Print / Copy choices) + Done.
 */
export function openPaymentReport(html: string, quoteText?: string): boolean {
  if (typeof document === "undefined") return false;
  closePaymentReport();
  mountPaymentReportPrintRoot(html);
  const quote = (quoteText && quoteText.trim()) || paymentReportHtmlToText(html);

  const overlay = document.createElement("div");
  overlay.id = PAYMENT_REPORT_OVERLAY_ID;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Payment report");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;background:#0a0a0a;";

  const iframe = document.createElement("iframe");
  iframe.title = "RvFOX Payment Report";
  iframe.style.cssText =
    "flex:1 1 auto;min-height:0;width:100%;border:0;background:#0a0a0a;";
  iframe.srcdoc = html;

  const bar = document.createElement("div");
  bar.style.cssText =
    "display:flex;gap:8px;padding:12px 14px;padding-bottom:max(12px,env(safe-area-inset-bottom));background:#111;border-top:1px solid rgba(255,255,255,.12);";

  const mk = (label: string, primary?: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = primary
      ? "flex:1;min-height:44px;border:0;border-radius:12px;font-weight:800;background:#c9a227;color:#0a0a0a;font-size:14px;"
      : "min-height:44px;padding:0 16px;border:0;border-radius:12px;font-weight:800;background:rgba(255,255,255,.12);color:#fff;font-size:14px;";
    return b;
  };

  const shareBtn = mk("Share", true);
  shareBtn.setAttribute("aria-haspopup", "dialog");
  shareBtn.setAttribute("aria-expanded", "false");
  const doneBtn = mk("Done");
  doneBtn.onclick = () => closePaymentReport();
  bar.append(shareBtn, doneBtn);

  // Share choices sheet: Text / Share / Print / Copy.
  const sheet = document.createElement("div");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", "Share payment quote");
  sheet.hidden = true;
  sheet.style.cssText =
    "display:none;flex-direction:column;gap:8px;padding:12px 14px;padding-bottom:max(12px,env(safe-area-inset-bottom));background:#111;border-top:1px solid rgba(255,255,255,.12);";

  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.style.cssText =
    "margin:0;min-height:16px;text-align:center;font:600 12px system-ui,sans-serif;color:#c9a227;";
  const setStatus = (msg: string) => {
    status.textContent = msg;
  };

  const option = (label: string, sub: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.style.cssText =
      "display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:2px;min-height:48px;padding:8px 14px;border:0;border-radius:12px;background:rgba(255,255,255,.10);color:#fff;text-align:left;font:800 15px system-ui,sans-serif;";
    const t = document.createElement("span");
    t.textContent = label;
    const s = document.createElement("span");
    s.textContent = sub;
    s.style.cssText = "font:500 11px system-ui,sans-serif;color:rgba(255,255,255,.6);";
    b.append(t, s);
    return b;
  };

  const textBtn = option("Text", "Open Messages with the quote filled in");
  const socialBtn = option("Share", "Messages, Mail, social apps, AirDrop");
  const printBtn = option("Print", "Print or save as PDF");
  const copyBtn = option("Copy", "Copy the quote to paste anywhere");
  const cancelBtn = mk("Cancel");
  cancelBtn.style.width = "100%";

  const setSheetOpen = (open: boolean) => {
    sheet.hidden = !open;
    sheet.style.display = open ? "flex" : "none";
    bar.style.display = open ? "none" : "flex";
    shareBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) setStatus("");
  };
  shareBtn.onclick = () => setSheetOpen(true);
  cancelBtn.onclick = () => setSheetOpen(false);

  // Pre-build the PDF so Print inside the native app can open the share
  // sheet straight from the tap (iOS drops user activation after an await).
  let pdfFile: File | null = null;
  let pdfPending: Promise<File | null> | null = null;
  const ensurePdf = (): Promise<File | null> => {
    pdfPending ??=
      typeof File === "function"
        ? buildPaymentQuotePdf(quote, html)
            .then((bytes) => {
              pdfFile = new File([new Uint8Array(bytes)], "RvFOX-Payment-Quote.pdf", {
                type: "application/pdf",
              });
              return pdfFile;
            })
            .catch(() => null)
        : Promise.resolve(null);
    return pdfPending;
  };
  void ensurePdf();

  const nativeShare = async (data: ShareData): Promise<"shared" | "cancelled" | "failed"> => {
    if (typeof navigator.share !== "function") return "failed";
    try {
      await navigator.share(data);
      return "shared";
    } catch (e) {
      return isShareAbort(e) ? "cancelled" : "failed";
    }
  };

  textBtn.onclick = () => {
    if (isIOSDevice() || /Android/i.test(navigator.userAgent)) {
      const a = document.createElement("a");
      a.href = paymentQuoteSmsHref(quote, navigator.userAgent);
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    void copyText(quote).then((ok) =>
      setStatus(ok ? "Quote copied - paste it into a text or email." : "Could not copy the quote."),
    );
  };

  socialBtn.onclick = () => {
    void nativeShare({ title: "RvFOX Payment Quote", text: quote }).then(async (res) => {
      if (res === "shared" || res === "cancelled") return;
      const ok = await copyText(quote);
      setStatus(ok ? "Sharing isn't available here - quote copied instead." : "Could not share the quote.");
    });
  };

  const sharePdfForPrint = async (file: File | null) => {
    if (file && typeof navigator.canShare === "function") {
      const payload: ShareData = { files: [file], title: "RvFOX Payment Quote" };
      let can = false;
      try {
        can = navigator.canShare(payload);
      } catch {
        can = false;
      }
      if (can) {
        const res = await nativeShare(payload);
        if (res === "shared") {
          setStatus("Pick Print in the share sheet.");
          return;
        }
        if (res === "cancelled") return;
      }
    }
    // Browsers without file sharing: hand over the PDF file instead.
    if (file) {
      try {
        const href = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = href;
        a.download = file.name;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
        setStatus("PDF downloaded.");
        return;
      } catch {
        /* fall through */
      }
    }
    const res = await nativeShare({ title: "RvFOX Payment Quote", text: quote });
    if (res === "shared" || res === "cancelled") return;
    const ok = await copyText(quote);
    setStatus(ok ? "Printing isn't available here - quote copied instead." : "Printing isn't available here.");
  };

  printBtn.onclick = () => {
    // Print a real PDF of the quote through the share sheet (iOS lists Print /
    // Save to Files there). This avoids window.print() inside the iOS /
    // Capacitor web view, which printed a blank page. Desktop keeps the
    // browser print dialog on the top-level page.
    if (isNativeShell() || isIOSDevice()) {
      if (pdfFile) void sharePdfForPrint(pdfFile);
      else void ensurePdf().then((f) => sharePdfForPrint(f));
      return;
    }
    try {
      printPaymentReportTopLevel(html);
    } catch {
      void ensurePdf().then((f) => sharePdfForPrint(f));
    }
  };

  copyBtn.onclick = () => {
    void copyText(quote).then((ok) => setStatus(ok ? "Quote copied." : "Could not copy the quote."));
  };

  sheet.append(status, textBtn, socialBtn, printBtn, copyBtn, cancelBtn);

  overlay.append(iframe, sheet, bar);
  document.body.append(overlay);

  paymentReportEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (!sheet.hidden) {
      setSheetOpen(false);
      return;
    }
    closePaymentReport();
  };
  document.addEventListener("keydown", paymentReportEscape);
  return true;
}
