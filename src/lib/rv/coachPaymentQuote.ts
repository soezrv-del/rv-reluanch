/**
 * Last Loan Calculator (rvCAL) quote per coach, so the coach details share
 * can include the payment David actually ran.
 *
 * The calculator saves its quote when the Payment report is opened.
 * The Share kit reads it when the Payment section is included.
 */

export type CoachPaymentQuote = {
  /** Coach chip from the calculator handoff, e.g. "2023 Tiffin Allegro Bus · 45OPP". Empty when the calculator was opened plain. */
  label: string;
  price: number;
  downPct: number;
  downPayment: number;
  apr: number;
  termMonths: number;
  monthlyPayment: number;
  amountFinanced: number;
  taxAmount: number;
  registrationFees: number;
  totalInterest: number;
  totalPaid: number;
  savedAt: number;
};

export const COACH_PAYMENT_QUOTES_KEY = "rvfox_coach_payment_quotes_v1";
const MAX_QUOTES = 20;

type Store = { last?: CoachPaymentQuote; byCoach: Record<string, CoachPaymentQuote> };

/** Loose key so "2023 Tiffin  Allegro Bus · 45OPP" and "2023 tiffin allegro bus 45opp" match. */
export function coachQuoteKey(label: string | null | undefined): string {
  return String(label ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function coachQuoteLabel(c: {
  year?: string | number | null;
  make?: string | null;
  model?: string | null;
  floorplan?: string | null;
}): string {
  const core = [c.year, c.make, c.model]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .join(" ");
  const fpRaw = String(c.floorplan ?? "").trim();
  const fp = /^any(\s+floorplan)?$/i.test(fpRaw) ? "" : fpRaw;
  return fp ? `${core} · ${fp}` : core;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readStore(): Store {
  const s = storage();
  if (!s) return { byCoach: {} };
  try {
    const raw = s.getItem(COACH_PAYMENT_QUOTES_KEY);
    if (!raw) return { byCoach: {} };
    const parsed = JSON.parse(raw) as Store;
    return { last: parsed.last, byCoach: parsed.byCoach ?? {} };
  } catch {
    return { byCoach: {} };
  }
}

export function saveCoachPaymentQuote(
  quote: Omit<CoachPaymentQuote, "savedAt" | "label"> & {
    label?: string | null;
    savedAt?: number;
  },
): CoachPaymentQuote | null {
  if (!(quote.price > 0) || !(quote.monthlyPayment > 0)) return null;
  const full: CoachPaymentQuote = {
    ...quote,
    label: String(quote.label ?? "").trim(),
    savedAt: quote.savedAt ?? Date.now(),
  };
  const store = readStore();
  store.last = full;
  const key = coachQuoteKey(full.label);
  if (key) store.byCoach[key] = full;
  const keys = Object.keys(store.byCoach);
  if (keys.length > MAX_QUOTES) {
    keys
      .sort((a, b) => store.byCoach[a]!.savedAt - store.byCoach[b]!.savedAt)
      .slice(0, keys.length - MAX_QUOTES)
      .forEach((k) => delete store.byCoach[k]);
  }
  try {
    storage()?.setItem(COACH_PAYMENT_QUOTES_KEY, JSON.stringify(store));
  } catch {
    /* storage full / blocked: quote still lives for this session only if caller keeps it */
  }
  return full;
}

/**
 * Quote saved for this coach. A quote saved without a coach label (plain
 * calculator open) is used only when it is the most recent quote and no
 * labeled quote exists for this coach.
 */
export function loadCoachPaymentQuote(label: string): CoachPaymentQuote | null {
  const store = readStore();
  const key = coachQuoteKey(label);
  if (key && store.byCoach[key]) return store.byCoach[key]!;
  if (store.last && !coachQuoteKey(store.last.label)) return store.last;
  return null;
}

const money = (n: number, digits = 0) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export function coachPaymentRows(q: CoachPaymentQuote): { label: string; value: string }[] {
  const years = q.termMonths / 12;
  const term = Number.isInteger(years)
    ? `${q.termMonths} months (${years} yr)`
    : `${q.termMonths} months`;
  const down = Number.isInteger(q.downPct) ? `${q.downPct}` : q.downPct.toFixed(1);
  const rows = [
    { label: "Est. Monthly", value: `${money(q.monthlyPayment, 2)}/mo` },
    { label: "Term", value: term },
    { label: "APR", value: `${q.apr.toFixed(2)}%` },
    { label: "Vehicle Price", value: money(q.price) },
  ];
  if (q.taxAmount > 0) rows.push({ label: "Sales Tax", value: money(q.taxAmount) });
  if (q.registrationFees > 0) rows.push({ label: "Registration", value: money(q.registrationFees) });
  if (q.downPayment > 0) rows.push({ label: `Down Payment (${down}%)`, value: `-${money(q.downPayment)}` });
  rows.push({ label: "Amount Financed", value: money(q.amountFinanced) });
  rows.push({ label: "Total of Payments", value: money(q.totalPaid, 2) });
  rows.push({ label: "Total Interest", value: money(q.totalInterest, 2) });
  return rows;
}

export function coachPaymentText(q: CoachPaymentQuote): string {
  return ["RvFOX Payment Quote", ...coachPaymentRows(q).map((r) => `${r.label}: ${r.value}`)].join("\n");
}

/** Query params that carry the payment on the shared /report/facts link. */
export function coachPaymentSearchParams(q: CoachPaymentQuote): Record<string, string> {
  const r = (n: number) => String(Math.round(n * 100) / 100);
  return {
    pay: "1",
    pprice: r(q.price),
    pdown: r(q.downPct),
    pdownamt: r(q.downPayment),
    papr: r(q.apr),
    pterm: r(q.termMonths),
    pmo: r(q.monthlyPayment),
    pfin: r(q.amountFinanced),
    ptax: r(q.taxAmount),
    preg: r(q.registrationFees),
    pint: r(q.totalInterest),
    ptotal: r(q.totalPaid),
  };
}

export function coachPaymentFromSearch(
  search: Record<string, unknown>,
): CoachPaymentQuote | null {
  if (String(search.pay ?? "") !== "1") return null;
  const n = (v: unknown) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : 0;
  };
  const q: CoachPaymentQuote = {
    label: "",
    price: n(search.pprice),
    downPct: n(search.pdown),
    downPayment: n(search.pdownamt),
    apr: n(search.papr),
    termMonths: n(search.pterm),
    monthlyPayment: n(search.pmo),
    amountFinanced: n(search.pfin),
    taxAmount: n(search.ptax),
    registrationFees: n(search.preg),
    totalInterest: n(search.pint),
    totalPaid: n(search.ptotal),
    savedAt: 0,
  };
  return q.monthlyPayment > 0 && q.price > 0 ? q : null;
}

/** Append the payment to share text and the link, and add a Payment section. */
export function withCoachPayment<T extends {
  sections: { title: string; rows: { label: string; value: string }[] }[];
  path: string;
  shareText: string;
}>(report: T, q: CoachPaymentQuote | null | undefined): T {
  if (!q) return report;
  const params = new URLSearchParams(coachPaymentSearchParams(q));
  const path = `${report.path}${report.path.includes("?") ? "&" : "?"}${params.toString()}`;
  return {
    ...report,
    sections: [...report.sections, { title: "Payment", rows: coachPaymentRows(q) }],
    path,
    shareText: `${report.shareText}\n\n${coachPaymentText(q)}`,
  };
}
