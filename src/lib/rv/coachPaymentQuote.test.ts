import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COACH_PAYMENT_QUOTES_KEY,
  coachPaymentFromSearch,
  coachPaymentSearchParams,
  coachQuoteLabel,
  loadCoachPaymentQuote,
  saveCoachPaymentQuote,
  withCoachPayment,
} from "./coachPaymentQuote.ts";
import { buildFactsShareReport, factsReportSearch } from "./shareReport.ts";

const root = dirname(fileURLToPath(import.meta.url));

function stubStorage() {
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
    },
  });
  return m;
}

const coach = { year: "2023", make: "Tiffin", model: "Allegro Bus", floorplan: "45OPP" };
const quote = {
  label: coachQuoteLabel(coach),
  price: 450000,
  downPct: 20,
  downPayment: 90000,
  apr: 7.25,
  termMonths: 240,
  monthlyPayment: 2844.12,
  amountFinanced: 360000,
  taxAmount: 0,
  registrationFees: 0,
  totalInterest: 322588.8,
  totalPaid: 682588.8,
};

test("calculator quote saved for a coach is found by the coach details share", () => {
  stubStorage();
  saveCoachPaymentQuote(quote);
  const found = loadCoachPaymentQuote(coachQuoteLabel(coach));
  assert.ok(found);
  assert.equal(found!.monthlyPayment, 2844.12);
  assert.equal(found!.amountFinanced, 360000);
  // Different coach does not pick up this coach's labeled quote.
  assert.equal(loadCoachPaymentQuote("2022 Winnebago Revel "), null);
});

test("quote saved from a plain calculator open (no coach label) is used as fallback", () => {
  stubStorage();
  saveCoachPaymentQuote({ ...quote, label: null });
  assert.ok(loadCoachPaymentQuote(coachQuoteLabel(coach)));
});

test("coach label ignores 'Any floorplan' and punctuation differences", () => {
  assert.equal(coachQuoteLabel({ ...coach, floorplan: "Any floorplan" }), "2023 Tiffin Allegro Bus");
  stubStorage();
  saveCoachPaymentQuote(quote);
  assert.ok(loadCoachPaymentQuote("2023 tiffin allegro bus 45opp"));
});

test("empty calculator does not save a quote", () => {
  const m = stubStorage();
  assert.equal(saveCoachPaymentQuote({ ...quote, price: 0 }), null);
  assert.equal(m.has(COACH_PAYMENT_QUOTES_KEY), false);
});

const spec = {
  type: "Class A",
  fuelType: "Diesel",
  chassis: "Freightliner",
  lengthFt: "45 ft",
  sleeps: "6",
} as never;

test("include payments ON: payment is in share text, link, and report sections (PDF / web)", () => {
  const base = buildFactsShareReport({ year: coach.year, make: coach.make, series: coach.model, floorplan: coach.floorplan, spec });
  const saved = { ...quote, savedAt: 1 };
  const out = withCoachPayment(base, saved);
  assert.match(out.shareText, /RvFOX Payment Quote/);
  assert.match(out.shareText, /Est\. Monthly: \$2,844\.12\/mo/);
  assert.match(out.shareText, /Amount Financed: \$360,000/);
  const pay = out.sections.find((s) => s.title === "Payment");
  assert.ok(pay, "Payment section missing");
  assert.ok(pay!.rows.some((r) => r.label === "Est. Monthly" && r.value === "$2,844.12/mo"));
  const url = new URL(out.path, "https://rvmax.app");
  assert.equal(url.searchParams.get("pay"), "1");
  assert.equal(url.searchParams.get("make"), "Tiffin");
  // The /report/facts web page reads the payment back from the link.
  const raw = Object.fromEntries(url.searchParams.entries());
  const search = factsReportSearch(raw);
  assert.ok(search.payment);
  const back = coachPaymentFromSearch(search.payment!);
  assert.ok(back);
  assert.equal(back!.monthlyPayment, 2844.12);
  assert.equal(back!.termMonths, 240);
  const web = withCoachPayment(base, back);
  assert.ok(web.sections.some((s) => s.title === "Payment"));
});

test("include payments OFF: share payload is unchanged", () => {
  const base = buildFactsShareReport({ year: coach.year, make: coach.make, series: coach.model, floorplan: coach.floorplan, spec });
  const out = withCoachPayment(base, null);
  assert.equal(out, base);
  assert.doesNotMatch(out.shareText, /Payment Quote/);
  assert.equal(out.sections.some((s) => s.title === "Payment"), false);
  assert.doesNotMatch(out.path, /pay=1/);
  assert.equal(coachPaymentFromSearch({}), null);
  assert.deepEqual(factsReportSearch({ make: "Tiffin", series: "Allegro Bus", year: "2023" }).payment, undefined);
  assert.ok(coachPaymentSearchParams({ ...quote, savedAt: 1 }).pay === "1");
});

test("wiring: calculator saves the quote; Share kit reads Payment toggle and saved quote", () => {
  const cal = readFileSync(join(root, "../../components/rvcal/RvCalApp.tsx"), "utf8");
  const kit = readFileSync(join(root, "../../components/rvshare/RvShareKit.tsx"), "utf8");
  const route = readFileSync(join(root, "../../routes/report/facts.tsx"), "utf8");
  assert.match(cal, /saveCoachPaymentQuote\(/);
  assert.match(kit, /include\.payment/);
  assert.match(kit, /loadCoachPaymentQuote\(/);
  assert.match(kit, /withCoachPayment\(buildFactsShareReport\(/);
  assert.match(route, /coachPaymentFromSearch\(search\.payment/);
});
