/**
 * Real PDF for the coach report + comparison report exports (pdf-lib).
 *
 * Why: the export preview's "Save as PDF / Print" button called
 * iframe.contentWindow.print(), which iOS Safari and the Capacitor iOS
 * WKWebView ignore silently (no dialog, no error). On iPhone we now build a
 * genuine PDF from the report on screen and hand it to the iOS share sheet
 * (Print / Save to Files / Mail / Messages).
 *
 * Layout: one-page Carfax-style sheet — navy header banner with RvFOX
 * branding, coach identity bar, highlight cards, clean tables, subtle footer.
 */

export type PdfBlock =
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | { kind: "row"; cells: string[] };

export type ReportPdfInput = {
  title: string;
  subtitle?: string;
  /** "compare" when the source is the comparison report. */
  variant: "compare" | "coach";
  blocks: PdfBlock[];
  generatedAt?: string;
};

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 34;

// Same sapphire blue as the RvFOX share-report banner (#1648C8).
const NAVY = [22 / 255, 72 / 255, 200 / 255] as const;
const BLUE = [30 / 255, 99 / 255, 214 / 255] as const;
const INK = [17 / 255, 24 / 255, 39 / 255] as const;
const MUTED = [90 / 255, 102 / 255, 122 / 255] as const;
const LINE = [214 / 255, 222 / 255, 233 / 255] as const;
const BAND = [238 / 255, 244 / 255, 251 / 255] as const;
const ZEBRA = [247 / 255, 249 / 255, 252 / 255] as const;
const RED = [196 / 255, 30 / 255, 42 / 255] as const;

/** Standard PDF fonts are WinAnsi only — normalize the common Unicode bits. */
export function pdfSafe(s: string): string {
  return s
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u00b7]/g, "-")
    .replace(/\u00d7/g, "x")
    .replace(/\u00a0/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const SKIP_TEXT =
  /^(save \/ print pdf|preparing pdf|preview open.*|shared .*|report downloaded.*|print dialog opened.*)$/i;

function isHidden(el: Element): boolean {
  const cls = typeof el.className === "string" ? el.className : "";
  if (el.hasAttribute("data-no-export")) return true;
  if (/(^|\s)(hidden|print:hidden)(\s|$)/.test(cls)) return true;
  if (el.getAttribute("aria-hidden") === "true" && !el.textContent?.trim()) return true;
  const tag = el.tagName.toLowerCase();
  return tag === "script" || tag === "style" || tag === "svg" || tag === "noscript";
}

function classOf(el: Element): string {
  return typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
}

function textOf(el: Element): string {
  // Join child text with spaces so "COACH 1" + "2026 DRV" don't glue together.
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = n.nodeValue || "";
      if (t.trim()) parts.push(t.trim());
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (isHidden(e)) return;
    e.childNodes.forEach(walk);
  };
  walk(el);
  return pdfSafe(parts.join(" "));
}

function isGridRow(el: Element): boolean {
  const cls = classOf(el);
  if (!/(^|\s)grid(\s|$)/.test(cls)) return false;
  const kids = Array.from(el.children).filter((k) => !isHidden(k));
  return kids.length >= 2;
}

/** Turn the sanitized report DOM into headings, paragraphs and table rows. */
export function extractReportBlocks(root: Element): PdfBlock[] {
  const out: PdfBlock[] = [];
  const push = (b: PdfBlock) => {
    const t = b.kind === "row" ? b.cells.join("") : b.text;
    if (!t.trim()) return;
    if (b.kind !== "row" && SKIP_TEXT.test(b.text)) return;
    const prev = out[out.length - 1];
    if (prev && b.kind !== "row" && prev.kind !== "row" && prev.text === b.text) return;
    out.push(b);
  };

  const walk = (el: Element) => {
    if (isHidden(el)) return;
    if (isGridRow(el)) {
      const cells = Array.from(el.children)
        .filter((k) => !isHidden(k))
        .map((k) => textOf(k));
      if (cells.some((c) => c)) {
        push({ kind: "row", cells });
        return;
      }
    }
    const kids = Array.from(el.children).filter((k) => !isHidden(k) || k.tagName.toLowerCase() === "svg");
    const elementKids = kids.filter((k) => k.tagName.toLowerCase() !== "svg");
    const hasBlockKid = elementKids.some((k) => {
      const tag = k.tagName.toLowerCase();
      return !/^(span|b|strong|i|em|small|a|sup|sub|label)$/.test(tag);
    });
    if (!elementKids.length || !hasBlockKid) {
      const t = textOf(el);
      if (t) {
        const tag = el.tagName.toLowerCase();
        const label = /^(ai difference summary|comparison report)$/i.test(t);
        push({ kind: /^h[1-6]$/.test(tag) || (label && !/^comparison report$/i.test(t)) ? "heading" : "text", text: t });
      }
      return;
    }
    // Section title: compare sections mark themselves.
    if (el.hasAttribute("data-compare-section")) {
      const first = elementKids[0];
      const title = first ? textOf(first) : "";
      if (title) push({ kind: "heading", text: title });
      elementKids.slice(title ? 1 : 0).forEach(walk);
      return;
    }
    elementKids.forEach(walk);
  };

  Array.from(root.children).forEach(walk);
  // Direct text on root
  return out;
}

type Font = {
  widthOfTextAtSize: (t: string, s: number) => number;
};

function wrap(text: string, font: Font, size: number, maxW: number, maxLines = 6): string[] {
  const words = text.split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? cur + " " + w : w;
    if (font.widthOfTextAtSize(next, size) <= maxW || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  // Hard-break any single word wider than the column.
  const fixed: string[] = [];
  for (const l of lines) {
    let s = l;
    while (font.widthOfTextAtSize(s, size) > maxW && s.length > 1) {
      let cut = s.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(s.slice(0, cut), size) > maxW) cut--;
      fixed.push(s.slice(0, cut));
      s = s.slice(cut);
    }
    fixed.push(s);
  }
  if (fixed.length > maxLines) {
    const kept = fixed.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, "") + "...";
    return kept;
  }
  return fixed.length ? fixed : [""];
}

function clipTo(text: string, font: Font, size: number, maxW: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxW) return text;
  let s = text;
  while (s.length > 1 && font.widthOfTextAtSize(s + "...", size) > maxW) s = s.slice(0, -1);
  return s + "...";
}

export async function buildReportPdf(input: ReportPdfInput): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const C = (c: readonly [number, number, number]) => rgb(c[0], c[1], c[2]);

  const blocks = input.blocks;
  const isCompare = input.variant === "compare";

  // Column count from the widest table row.
  const rowWidths = blocks.filter((b) => b.kind === "row").map((b) => (b as { cells: string[] }).cells.length);
  const cols = rowWidths.length ? Math.max(...rowWidths) : 1;

  // Split blocks: leading identity text (before first row) becomes the identity bar.
  const firstRow = blocks.findIndex((b) => b.kind === "row");
  const lead = (firstRow >= 0 ? blocks.slice(0, firstRow) : blocks).filter((b) => b.kind !== "row") as Array<{
    kind: "heading" | "text";
    text: string;
  }>;
  const rest = firstRow >= 0 ? blocks.slice(firstRow) : [];

  const contentW = PAGE_W - MARGIN * 2;
  const HEADER_H = 62;
  const FOOTER_TOP = 46;

  // Highlight cards: for compare, the first row(s) that carry ratings ("Rating" / "/ 5.0").
  type Card = { label: string; value: string; note?: string };
  let cards: Card[] = [];
  let bodyStart = 0;
  if (isCompare && rest.length && rest[0].kind === "row") {
    const r = rest[0] as { cells: string[] };
    if (/^rating/i.test(r.cells[0] || "")) {
      cards = r.cells.slice(1).map((c, i) => {
        const m = c.match(/(\d+(?:\.\d+)?)\s*\/\s*5(?:\.0)?/);
        const badge = /highest/i.test(c) ? "HIGHEST" : /lowest/i.test(c) ? "LOWEST" : "";
        return {
          label: "COACH " + (i + 1) + (badge ? " - " + badge : ""),
          value: m ? m[1] : c,
          note: m ? "RvFOX rating / 5.0" : undefined,
        };
      });
      bodyStart = 1;
    }
  }

  // Identity lines
  const identityTitle =
    pdfSafe(input.title.replace(/^RvFOX Pro\s*(Compare)?\s*(·|-)?\s*/i, "")) || pdfSafe(input.title);
  const identitySub = pdfSafe(input.subtitle || "");
  const leadTexts = lead.map((l) => l.text).filter((t) => t && !/^rv ?fox$/i.test(t));

  const pages: Array<ReturnType<typeof pdf.addPage>> = [];
  const newPage = () => {
    const p = pdf.addPage([PAGE_W, PAGE_H]);
    pages.push(p);
    // Header banner
    p.drawRectangle({ x: 0, y: PAGE_H - HEADER_H, width: PAGE_W, height: HEADER_H, color: C(NAVY) });
    p.drawRectangle({ x: 0, y: PAGE_H - HEADER_H - 4, width: PAGE_W, height: 4, color: rgb(0.49, 0.66, 0.95) });
    p.drawText("Rv", { x: MARGIN, y: PAGE_H - 36, size: 24, font: bold, color: rgb(1, 1, 1) });
    const rvW = bold.widthOfTextAtSize("Rv", 24);
    p.drawText("FOX", { x: MARGIN + rvW, y: PAGE_H - 36, size: 24, font: bold, color: rgb(0.49, 0.77, 1) });
    const foxW = bold.widthOfTextAtSize("FOX", 24);
    p.drawText("PRO", { x: MARGIN + rvW + foxW + 6, y: PAGE_H - 34, size: 11, font: bold, color: rgb(1, 1, 1) });
    p.drawText("Know Before You Buy", { x: MARGIN, y: PAGE_H - 50, size: 8, font, color: rgb(0.75, 0.82, 0.93) });
    const docLabel = isCompare ? "COMPARISON REPORT" : "VEHICLE REPORT";
    const dlW = bold.widthOfTextAtSize(docLabel, 13);
    p.drawText(docLabel, { x: PAGE_W - MARGIN - dlW, y: PAGE_H - 32, size: 13, font: bold, color: rgb(1, 1, 1) });
    const date = pdfSafe(input.generatedAt || new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }));
    const dW = font.widthOfTextAtSize(date, 8.5);
    p.drawText(date, { x: PAGE_W - MARGIN - dW, y: PAGE_H - 47, size: 8.5, font, color: rgb(0.75, 0.82, 0.93) });
    return p;
  };

  let page = newPage();
  let y = PAGE_H - HEADER_H - 4;

  // Identity bar
  {
    const titleLines = wrap(identityTitle, bold, 13, contentW - 20, 2);
    const subLines = identitySub ? [clipTo(identitySub, font, 8.5, contentW - 20)] : [];
    const h = 12 + titleLines.length * 16 + subLines.length * 11 + 6;
    page.drawRectangle({ x: 0, y: y - h, width: PAGE_W, height: h, color: C(BAND) });
    let ty = y - 12 - 11;
    for (const l of titleLines) {
      page.drawText(l, { x: MARGIN, y: ty, size: 13, font: bold, color: C(NAVY) });
      ty -= 16;
    }
    for (const l of subLines) {
      page.drawText(l, { x: MARGIN, y: ty + 2, size: 8.5, font, color: C(MUTED) });
      ty -= 11;
    }
    y -= h + 10;
  }

  // Measure + draw body with auto-fit scale so it lands on one page when possible.
  type Op =
    | { t: "cards" }
    | { t: "heading"; text: string }
    | { t: "text"; text: string }
    | { t: "row"; cells: string[]; head?: boolean; zebra?: boolean };

  const ops: Op[] = [];
  if (cards.length) ops.push({ t: "cards" });
  // Lead summary text (e.g. report intro) after identity
  for (const l of leadTexts) {
    if (l === identityTitle) continue;
    ops.push({ t: "text", text: l });
  }
  let zebra = 0;
  let prevRowCols = 0;
  rest.slice(bodyStart).forEach((b) => {
    if (b.kind === "row") {
      const cells = b.cells;
      // Coach identity row: first cell label "Coach"
      const head = /^coach$/i.test(cells[0] || "") && prevRowCols === 0;
      ops.push({ t: "row", cells, head, zebra: zebra++ % 2 === 1 });
      prevRowCols = cells.length;
    } else if (b.kind === "heading") {
      ops.push({ t: "heading", text: b.text });
      zebra = 0;
    } else {
      ops.push({ t: "text", text: b.text });
    }
  });

  const labelW = cols >= 3 ? 118 : 140;
  const colW = cols > 1 ? (contentW - labelW) / (cols - 1) : contentW;

  const layout = (scale: number) => {
    const s = (n: number) => n * scale;
    let total = 0;
    const measured = ops.map((op) => {
      if (op.t === "cards") {
        const h = s(58) + s(8);
        total += h;
        return { op, h, lines: [] as string[][] };
      }
      if (op.t === "heading") {
        const h = s(24);
        total += h;
        return { op, h, lines: [] as string[][] };
      }
      if (op.t === "text") {
        const lines = [wrap(op.text, font, s(8.5), contentW, 12)];
        const h = lines[0].length * s(11) + s(4);
        total += h;
        return { op, h, lines };
      }
      const lines = op.cells.map((c, i) =>
        wrap(c, op.head || i === 0 ? bold : font, s(op.head ? 8.5 : 8), (i === 0 && cols > 1 ? labelW : cols > 1 ? colW : contentW) - 10, 4),
      );
      const maxL = Math.max(1, ...lines.map((l) => l.length));
      const h = maxL * s(10) + s(7);
      total += h;
      return { op, h, lines };
    });
    return { measured, total };
  };

  const availFirst = y - FOOTER_TOP - 8;
  let scale = 1;
  let L = layout(scale);
  while (L.total > availFirst && scale > 0.62) {
    scale = Math.round((scale - 0.04) * 100) / 100;
    L = layout(scale);
  }
  const s = (n: number) => n * scale;

  const ensure = (h: number) => {
    if (y - h < FOOTER_TOP) {
      page = newPage();
      y = PAGE_H - HEADER_H - 4 - 14;
    }
  };

  for (const m of L.measured) {
    const op = m.op;
    ensure(m.h);
    if (op.t === "cards") {
      const n = cards.length;
      const gap = 8;
      const w = (contentW - gap * (n - 1)) / n;
      const h = s(58);
      cards.forEach((c, i) => {
        const x = MARGIN + i * (w + gap);
        const top = /HIGHEST/.test(c.label);
        page.drawRectangle({
          x,
          y: y - h,
          width: w,
          height: h,
          color: top ? rgb(0.91, 0.97, 0.93) : C(BAND),
          borderColor: top ? rgb(0.2, 0.62, 0.38) : C(LINE),
          borderWidth: 1,
        });
        page.drawText(clipTo(c.label, bold, s(7), w - 16), { x: x + 8, y: y - s(13), size: s(7), font: bold, color: top ? rgb(0.1, 0.45, 0.25) : C(BLUE) });
        page.drawText(clipTo(c.value, bold, s(22), w - 16), { x: x + 8, y: y - s(37), size: s(22), font: bold, color: C(NAVY) });
        if (c.note) page.drawText(c.note, { x: x + 8, y: y - s(50), size: s(7), font, color: C(MUTED) });
      });
      y -= m.h;
      continue;
    }
    if (op.t === "heading") {
      const h = m.h;
      y -= s(8);
      page.drawRectangle({ x: MARGIN, y: y - s(15), width: contentW, height: s(15), color: C(NAVY) });
      page.drawText(clipTo(op.text.toUpperCase(), bold, s(8.5), contentW - 12), {
        x: MARGIN + 6,
        y: y - s(11),
        size: s(8.5),
        font: bold,
        color: rgb(1, 1, 1),
      });
      y -= h - s(6);
      continue;
    }
    if (op.t === "text") {
      for (const l of m.lines[0]) {
        page.drawText(l, { x: MARGIN, y: y - s(9), size: s(8.5), font, color: C(INK) });
        y -= s(11);
      }
      y -= s(4);
      continue;
    }
    // row
    const h = m.h;
    if (op.head) {
      page.drawRectangle({ x: MARGIN, y: y - h, width: contentW, height: h, color: C(BAND) });
    } else if (op.zebra) {
      page.drawRectangle({ x: MARGIN, y: y - h, width: contentW, height: h, color: C(ZEBRA) });
    }
    let x = MARGIN;
    m.lines.forEach((lines, i) => {
      const w = cols > 1 ? (i === 0 ? labelW : colW) : contentW;
      const f = op.head || i === 0 ? bold : font;
      const size = s(op.head ? 8.5 : 8);
      lines.forEach((l, li) => {
        page.drawText(l, {
          x: x + 5,
          y: y - s(7) - size + s(1) - li * s(10),
          size,
          font: f,
          color: i === 0 && cols > 1 ? C(NAVY) : C(INK),
        });
      });
      x += w;
    });
    page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + contentW, y: y - h }, thickness: 0.5, color: C(LINE) });
    y -= h;
  }

  // Footers
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: MARGIN, y: FOOTER_TOP - 8 }, end: { x: PAGE_W - MARGIN, y: FOOTER_TOP - 8 }, thickness: 0.6, color: C(LINE) });
    p.drawText("RvFOX Pro - Know Before You Buy - rvmax.app", { x: MARGIN, y: 22, size: 8, font: bold, color: C(NAVY) });
    const note = "Estimates only - confirm on the unit sticker. Not a paid book.";
    p.drawText(note, { x: MARGIN, y: 11, size: 7, font, color: C(MUTED) });
    const pg = "Page " + (i + 1) + " of " + pages.length;
    p.drawText(pg, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(pg, 7.5), y: 22, size: 7.5, font, color: C(MUTED) });
    p.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 5, color: C(NAVY) });
    void RED;
  });

  pdf.setTitle(pdfSafe(input.title) || "RvFOX Report");
  pdf.setCreator("RvFOX Pro");
  pdf.setProducer("RvFOX Pro");
  return pdf.save();
}
