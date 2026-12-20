import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  PDFArray,
  PDFDocument,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";
import { buildShareReportPdf, reportFooterLine } from "./shareReportPdf.ts";
import { REPORT_FOOTER_NOTE, reportHighlightPills, type ShareReport } from "./shareReport.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const SAPPHIRE = [22 / 255, 72 / 255, 200 / 255];

/** Fill colour in effect when each text-showing operator (Tj / TJ) runs. */
function textColors(doc: PDFDocument): number[][] {
  const out: number[][] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFStream[] = [];
    if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i += 1) {
        const s = contents.lookup(i);
        if (s instanceof PDFStream) streams.push(s);
      }
    } else if (contents instanceof PDFStream) {
      streams.push(contents);
    }
    for (const stream of streams) {
      const bytes =
        stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
      const text = Buffer.from(bytes).toString("latin1").replace(/\((?:\.|[^\)])*\)/g, "()");
      const stack: number[][] = [];
      let fill = [0, 0, 0];
      const tokens = text.split(/\s+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i += 1) {
        const t = tokens[i];
        if (t === "q") stack.push(fill);
        else if (t === "Q") fill = stack.pop() ?? fill;
        else if (t === "rg") fill = tokens.slice(i - 3, i).map(Number);
        else if (t === "g") { const v = Number(tokens[i - 1]); fill = [v, v, v]; }
        else if (t === "k") {
          const [c, m, y, k] = tokens.slice(i - 4, i).map(Number);
          fill = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
        } else if (t === "Tj" || t === "TJ" || t === "'" || t === '"') out.push(fill);
      }
    }
  }
  return out;
}

function isPalette([r, g, b]: number[]): boolean {
  const near = (a: number, c: number) => Math.abs(a - c) < 0.004;
  const black = near(r, 0) && near(g, 0) && near(b, 0);
  const white = near(r, 1) && near(g, 1) && near(b, 1);
  const sapphire = near(r, SAPPHIRE[0]) && near(g, SAPPHIRE[1]) && near(b, SAPPHIRE[2]);
  return black || white || sapphire;
}

function literals(doc: PDFDocument): string {
  const chunks: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const list: PDFStream[] = [];
    if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i += 1) {
        const s = contents.lookup(i);
        if (s instanceof PDFStream) list.push(s);
      }
    } else if (contents instanceof PDFStream) list.push(contents);
    for (const stream of list) {
      const bytes =
        stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
      const text = Buffer.from(bytes).toString("latin1");
      for (const m of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) chunks.push(Buffer.from(m[1], "hex").toString("latin1"));
      for (const m of text.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) chunks.push(m[1]);
    }
  }
  return chunks.join("\n");
}

const sample: ShareReport = {
  kind: "facts",
  title: "2026 Entegra Coach Aspire 44B",
  eyebrow: "Vehicle report",
  generatedLabel: "December 20, 2026",
  photoUrl: null,
  headlines: [
    { label: "GVWR", value: "50,000 lbs" },
    { label: "Length", value: "44' 6\"" },
    { label: "Horsepower", value: "605 HP" },
    { label: "Engine", value: "Cummins X15 605HP" },
  ],
  sections: [
    { title: "Dimensions", rows: [{ label: "Length", value: "44' 6\"" }, { label: "Width", value: "8' 5\"" }] },
    { title: "Systems", rows: [{ label: "Warranty", value: "5-year structural" }, { label: "Condition", value: "New" }] },
    { title: "Payment", rows: [{ label: "Est. Monthly", value: "$3,097 /mo" }, { label: "APR", value: "7.99%" }] },
  ],
  sources: "OEM MY19-26 Cornerstone. RVUSA FCCC Not L9 Not 42Q class-typical confirm door sticker.",
  path: "/report/facts",
  shareTitle: "2026 Entegra Coach Aspire 44B",
  shareText: "2026 Entegra Coach Aspire 44B - RvFOX vehicle report",
  footerNote: "Specs should be confirmed on the unit sticker.",
  siteLabel: "rvmax.app",
  siteUrl: "https://rvmax.app",
};

test("report PDF text uses only sapphire, black, and white", async () => {
  const doc = await PDFDocument.load(await buildShareReportPdf(sample));
  const colors = textColors(doc);
  assert.ok(colors.length > 10, "expected text colour operators");
  const bad = colors.filter((c) => !isPalette(c));
  assert.deepEqual(bad, [], "non-palette text colours in report PDF");
});

test("report PDF is RvFOX branded with the clean page footer and no audit notes", async () => {
  const doc = await PDFDocument.load(await buildShareReportPdf(sample));
  const text = literals(doc);
  assert.ok(text.includes("RvFOX"));
  assert.equal(text.includes("RvFAX"), false);
  assert.ok(text.includes(reportFooterLine(1, 1)));
  assert.equal(reportFooterLine(1, 1), "\u00a9 RvFOX \u00b7 rvmax.app \u00b7 Page 1 of 1");
  assert.equal(REPORT_FOOTER_NOTE, "\u00a9 RvFOX \u00b7 rvmax.app");
  for (const leak of ["RVUSA", "FCCC", "Not L9", "Not 42Q", "class-typical", "OEM MY19", "unit sticker", "confirm door"]) {
    assert.equal(text.includes(leak), false, leak);
  }
  assert.ok(text.includes("$3,097 /mo"), "payment section still prints");
  assert.equal(doc.getTitle(), "2026 Entegra Coach Aspire 44B - RvFOX Vehicle Report");
});

test("highlight pills come only from real warranty / condition rows", () => {
  assert.deepEqual(
    reportHighlightPills(sample).map((p) => p.label + ": " + p.value),
    ["Warranty: 5-year structural", "Condition: New"],
  );
  const none = { ...sample, sections: [{ title: "Dimensions", rows: [{ label: "Length", value: "44 ft" }] }] };
  assert.deepEqual(reportHighlightPills(none), []);
});

const GRAY_HEX = /#(?:666(?:666)?|777(?:777)?|888(?:888)?|999(?:999)?|aaa(?:aaa)?|bbb(?:bbb)?|ccc(?:ccc)?|64748b|6b7280|4b5563|94a3b8|9ca3af|374151|6e7c8c|3d4d68|8e8e93|a39e96|5a6678|c5cedb)\b/i;
const GRAY_CLASS = /\btext-(?:gray|slate|zinc|neutral|stone)-\d{3}\b|\btext-muted(?:-foreground)?\b|\btext-dim\b/;

test("report PDF source has no muted/gray text colour", () => {
  const src = read("src/lib/rv/shareReportPdf.ts");
  assert.doesNotMatch(src, /MUTED/);
  assert.doesNotMatch(src, /rgb\(0\.[1-8]\d*,\s*0\.[1-8]\d*,\s*0\.[1-8]\d*\)/);
  assert.doesNotMatch(src, /RvFAX"/);
});

test("/report web page markup is RvFOX branded with the clean footer", () => {
  const page = read("src/components/report/ShareReportPage.tsx");
  assert.match(page, /report-brand">RvFOX</);
  assert.doesNotMatch(page, /RvFAX/);
  assert.doesNotMatch(page, /report\.sources/);
  assert.match(page, /Page 1 of 1/);
  assert.match(page, /report-pill-badge/);
  const route = read("src/routes/report/facts.tsx");
  assert.doesNotMatch(route, /RvFAX/);
});

test("/report web page CSS keeps sapphire, black, white text and no gray", () => {
  const css = read("src/styles.css");
  const start = css.indexOf("html:has(.report-page)");
  const end = css.indexOf(".lot-share-dock {", start);
  const block = css.slice(start, end);
  assert.ok(block.length > 500);
  const colors = [...block.matchAll(/(?:^|[^-])\bcolor:\s*([^;]+);/gm)].map((m) => m[1].trim().toLowerCase());
  for (const c of colors) {
    assert.ok(["#000000", "#ffffff", "#1648c8"].includes(c), "report text colour " + c);
  }
  assert.doesNotMatch(block, GRAY_HEX);
  assert.doesNotMatch(block, /#c48a5e/i);
  assert.match(css, /html\[data-theme="dark"\] \.report-page/);
  assert.match(css, /html\[data-theme="light"\] \.report-band/);
});

test("payment report HTML and PDF use the sapphire / black / white palette", () => {
  const rvCal = read("src/lib/rv/rvCal.ts");
  const styleStart = rvCal.indexOf("<style>", rvCal.indexOf("export function buildPdfReportHtml"));
  const style = rvCal.slice(styleStart, rvCal.indexOf("</style>", styleStart));
  const colors = [...style.matchAll(/(?:^|[;{\s])color:\s*(#[0-9a-f]{3,6})/gi)].map((m) => m[1].toLowerCase());
  assert.ok(colors.length > 5);
  for (const c of colors) assert.ok(["#000", "#fff", "#1648c8"].includes(c), "payment report text colour " + c);
  assert.doesNotMatch(style, /#c9a227|#e3c25a|#0b1f3a/i);

  // rvCal.ts imports extensionless modules, so check its pdf-lib colour constants directly.
  const pdfStart = rvCal.indexOf("export async function buildPaymentQuotePdf");
  const pdfSrc = rvCal.slice(pdfStart, rvCal.indexOf("\n}\n", pdfStart));
  const consts = [...pdfSrc.matchAll(/const (NAVY|GOLD|INK|MUTED|LINE|STRIPE) = rgb\(([^)]*)\)/g)];
  assert.equal(consts.length, 6);
  for (const [, name, args] of consts) {
    const rgb = args.split(",").map((part) => Number(Function("return (" + part.trim() + ")")()));
    if (name === "LINE" || name === "STRIPE") continue; // surfaces, not text
    assert.ok(isPalette(rgb), "payment PDF " + name + " text colour " + rgb.join(","));
  }
});
