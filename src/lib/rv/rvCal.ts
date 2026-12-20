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

/** Share/report label: drop the "Enter ZIP for tax" UI prompt; never print a placeholder. */
function shareStateLabel(stateLabel: string): string {
  const t = (stateLabel || "").trim();
  return /enter\s+zip/i.test(t) ? "" : t;
}

function shareMetaLine(stateLabel: string, credit: string, generated?: string): string {
  return [shareStateLabel(stateLabel), credit ? `Credit: ${escapeReportText(credit)}` : "", generated ? `Generated ${generated}` : ""]
    .filter(Boolean)
    .join(" · ");
}

export function buildPdfReportHtml(opts: {
  price: number;
  loan: LoanResult;
  downPct: number;
  stateLabel: string;
  credit: string;
}): string {
  const { price, loan, downPct, stateLabel, credit } = opts;
  const eqParts = [formatMoney(price, 0)];
  if (loan.taxAmount > 0) eqParts.push(`+ ${formatMoney(loan.taxAmount, 0)} tax`);
  if (loan.registrationFees > 0) eqParts.push(`+ ${formatMoney(loan.registrationFees, 0)} fees`);
  if (loan.negativeEquity > 0) {
    eqParts.push(`+ ${formatMoney(loan.negativeEquity, 0)} neg. equity`);
  }
  if (loan.equity > 0) {
    eqParts.push(`− ${formatMoney(loan.equity, 0)} trade equity`);
  }
  eqParts.push(`− ${formatMoney(loan.downPayment, 0)} down`);
  const equation = `${eqParts.join(" ")} = ${formatMoney(loan.amountFinanced, 0)} financed`;
  const termYears = loan.termMonths / 12;
  const termLabel = Number.isInteger(termYears)
    ? `${loan.termMonths} months (${termYears} yr)`
    : `${loan.termMonths} months`;
  const generated = escapeReportText(new Date().toLocaleString());

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>RvFOX Payment Report</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#0a0a0a;color:#fff;padding:32px;max-width:720px;margin:0 auto}
    h1{color:#c9a227} .row{display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid #333}
    .muted{color:#aaa;font-size:13px} .big{font-size:42px;font-weight:700}
    .eq{margin-top:16px;padding:12px;border:1px solid #444;border-radius:10px;font-family:ui-monospace,monospace;font-size:12px;line-height:1.5;color:#ddd}
    .warn{color:#f5a623}
    @media print{body{background:#fff;color:#111} h1{color:#8a7010} .muted{color:#555} .eq{color:#222} .warn{color:#a15c00}}
  </style></head><body>
  <h1>RvFOX Payment Report</h1>
  <p class="muted">${escapeReportText(shareMetaLine(stateLabel, credit, generated))}</p>
  <p class="big">${formatMoney(loan.monthlyPayment, 2)}<span class="muted"> /mo</span></p>
  <p class="muted">${termLabel} · ${formatPct(loan.apr)} APR · ${downPct}% down</p>
  <div class="row"><span>Vehicle Price</span><span>${formatMoney(price)}</span></div>
  ${loan.taxAmount > 0 ? `<div class="row"><span>Sales Tax</span><span>${formatMoney(loan.taxAmount)}</span></div>` : ""}
  ${loan.registrationFees > 0 ? `<div class="row"><span>Registration</span><span>${formatMoney(loan.registrationFees)}</span></div>` : ""}
  ${loan.negativeEquity > 0 ? `<div class="row"><span>Negative Equity</span><span class="warn">${formatMoney(loan.negativeEquity)}</span></div>` : ""}
  ${loan.equity > 0 ? `<div class="row"><span>Trade Equity Applied</span><span>−${formatMoney(loan.equity)}</span></div>` : ""}
  <div class="row"><span>Down Payment</span><span>−${formatMoney(loan.downPayment)}</span></div>
  <div class="row"><span><strong>Amount Financed</strong></span><span><strong>${formatMoney(loan.amountFinanced)}</strong></span></div>
  <div class="row"><span>Term</span><span>${termLabel}</span></div>
  <div class="row"><span>APR</span><span>${formatPct(loan.apr)}</span></div>
  <div class="row"><span><strong>Est. Monthly</strong></span><span><strong>${formatMoney(loan.monthlyPayment, 2)}</strong></span></div>
  <div class="row"><span>Total of Payments</span><span>${formatMoney(loan.totalPaid, 2)}</span></div>
  <div class="row"><span><strong>Total Interest</strong></span><span><strong>${formatMoney(loan.totalInterest, 2)}</strong></span></div>
  <div class="eq">${equation}</div>
  ${loan.negativeEquity > 0 ? `<p class="muted" style="margin-top:12px">Negative equity: trade payoff exceeds trade value. That balance is rolled into the amount financed.</p>` : ""}
  <p class="muted" style="margin-top:24px">Estimates only — not a credit offer. Confirm rates and fees with a dealer or lender.</p>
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
    [shareStateLabel(stateLabel), credit ? `Credit: ${credit}` : ""].filter(Boolean).join(" - "),
    "",
    `Est. Monthly: ${formatMoney(loan.monthlyPayment, 2)}/mo`,
    `${termLabel} at ${formatPct(loan.apr)} APR, ${downLabel}% down`,
    "",
    `Vehicle Price: ${formatMoney(price)}`,
  ];
  if (loan.taxAmount > 0) lines.push(`Sales Tax: ${formatMoney(loan.taxAmount)}`);
  if (loan.registrationFees > 0) lines.push(`Registration: ${formatMoney(loan.registrationFees)}`);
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
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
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

/** One-page PDF of the quote (pdf-lib, lazy-loaded). The iOS share sheet offers Print for PDFs. */
export async function buildPaymentQuotePdf(text: string): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = (l: string) =>
    l
      .replace(/[\u2212\u2013\u2014]/g, "-")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[^\x20-\x7e\xa0-\xff]/g, "-");
  let y = 740;
  text.split("\n").forEach((raw, i) => {
    const line = safe(raw);
    if (!line) {
      y -= 12;
      return;
    }
    const title = i === 0;
    const big = line.startsWith("Est. Monthly:");
    page.drawText(line.slice(0, 110), {
      x: 48,
      y,
      size: title ? 20 : big ? 18 : 12,
      font: title || big ? bold : font,
      color: title ? rgb(0.54, 0.44, 0.06) : rgb(0.07, 0.07, 0.07),
    });
    y -= title ? 32 : big ? 28 : 18;
  });
  return pdf.save();
}

function removePrintRoot(): void {
  document.getElementById(PAYMENT_REPORT_PRINT_ID)?.remove();
  document.getElementById(PAYMENT_REPORT_PRINT_STYLE_ID)?.remove();
}

/**
 * Print the report from the TOP-LEVEL page, not the iframe.
 * iframe.contentWindow.print() is ignored by iOS Safari / WKWebView.
 * The report body is copied into a hidden top-level node that is the only
 * thing shown under @media print.
 */
export function printPaymentReportTopLevel(html: string): void {
  removePrintRoot();
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const styleMatch = html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const root = document.createElement("div");
  root.id = PAYMENT_REPORT_PRINT_ID;
  root.innerHTML = bodyMatch ? bodyMatch[1] : html;
  const style = document.createElement("style");
  style.id = PAYMENT_REPORT_PRINT_STYLE_ID;
  const reportCss = styleMatch
    ? styleMatch[1].replace(/(^|})\s*body\s*\{/g, `$1#${PAYMENT_REPORT_PRINT_ID}{`)
    : "";
  style.textContent =
    `#${PAYMENT_REPORT_PRINT_ID}{display:none}` +
    "@media print{" +
    `body>*:not(#${PAYMENT_REPORT_PRINT_ID}){display:none!important}` +
    `#${PAYMENT_REPORT_PRINT_ID}{display:block!important;position:static!important}` +
    reportCss +
    `#${PAYMENT_REPORT_PRINT_ID}{background:#fff!important;color:#111!important;padding:0!important;max-width:none!important}` +
    "}";
  document.head.append(style);
  document.body.append(root);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener("afterprint", cleanup);
    removePrintRoot();
  };
  window.addEventListener("afterprint", cleanup);
  window.scrollTo(0, 0);
  window.print();
  // iOS Safari does not always fire afterprint; clean up lazily.
  window.setTimeout(cleanup, 60_000);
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
        ? buildPaymentQuotePdf(quote)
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
    // Desktop browsers without file sharing: download the PDF instead.
    if (file && !isIOSDevice() && !isNativeShell()) {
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
    // The Capacitor WKWebView cannot open the print dialog at all, so hand a
    // PDF to the iOS share sheet, which includes Print / Save to Files.
    if (isNativeShell()) {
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
