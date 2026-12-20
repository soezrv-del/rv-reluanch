import { REPORT_MARK_URL, reportHighlightPills, splitHeadlineNote, type ShareReport } from "./shareReport.ts";

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 36;
/** Note and URL sit in this band. Body baselines stay at or above it. */
const FOOTER_NOTE_Y = 42;
const FOOTER_URL_Y = 26;
const BODY_FLOOR = 72;
const SAPPHIRE = { r: 22 / 255, g: 72 / 255, b: 200 / 255 };
// Header / section accent: the original PDF banner sapphire blue (#1648C8).
const NAVY = { r: 22 / 255, g: 72 / 255, b: 200 / 255 };
const LINE = { r: 214 / 255, g: 222 / 255, b: 233 / 255 };
const BAND = { r: 238 / 255, g: 244 / 255, b: 251 / 255 };
const ZEBRA = { r: 247 / 255, g: 249 / 255, b: 252 / 255 };
const INK = { r: 0, g: 0, b: 0 };
const WHITE = { r: 1, g: 1, b: 1 };
/** Surfaces only (never text): soft sapphire tints and a subtle sapphire card border. */
const TINT = { r: 240 / 255, g: 245 / 255, b: 255 / 255 }; // #F0F5FF
const TINT_STRONG = { r: 232 / 255, g: 240 / 255, b: 254 / 255 }; // #E8F0FE
const BORDER = { r: 176 / 255, g: 196 / 255, b: 236 / 255 };
/** Footer line for every report page: "© RvFOX · rvmax.app · Page 1 of 1". */
export function reportFooterLine(pageNo: number, pageCount: number): string {
  return `© RvFOX · rvmax.app · Page ${pageNo} of ${pageCount}`;
}

type PdfFont = { widthOfTextAtSize: (text: string, size: number) => number };
type Wrapped = { lines: string[]; size: number };

async function fetchBytes(url: string, ms = 2500): Promise<Uint8Array | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.byteLength ? bytes : null;
  } catch {
    return null;
  }
}

function absoluteAsset(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (typeof window === "undefined") return path;
  return new URL(path, window.location.origin).href;
}

export async function buildShareReportPdf(report: ShareReport): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip: clipPath, endPath } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const logoBytes = await fetchBytes(absoluteAsset(REPORT_MARK_URL));
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (logoBytes) {
    try {
      logo = await pdf.embedPng(logoBytes);
    } catch {
      logo = null;
    }
  }

  let photo: Awaited<ReturnType<typeof pdf.embedJpg>> | null = null;
  let photoKind: "jpg" | "png" | null = null;
  if (report.photoUrl) {
    const bytes = await fetchBytes(absoluteAsset(report.photoUrl));
    if (bytes) {
      try {
        if (bytes[0] === 0xff && bytes[1] === 0xd8) {
          photo = await pdf.embedJpg(bytes);
          photoKind = "jpg";
        } else if (
          bytes[0] === 0x89 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x4e &&
          bytes[3] === 0x47
        ) {
          photo = await pdf.embedPng(bytes);
          photoKind = "png";
        }
      } catch {
        photo = null;
        photoKind = null;
      }
    }
  }
  void photoKind;

  const rows = report.sections.flatMap((section) => [
    { kind: "head" as const, text: section.title, zebra: 0 },
    ...section.rows.map((row, idx) => ({
      kind: "row" as const,
      label: row.label,
      value: row.value,
      zebra: idx,
    })),
  ]);

  const contentWidth = PAGE_W - MARGIN * 2;
  const headlineCol = report.headlines.length
    ? contentWidth / report.headlines.length
    : contentWidth;
  const headlineParts = report.headlines.map((item) => ({
    label: item.label,
    ...splitHeadlineNote(item.value),
  }));
  const headlineNotes = headlineParts.map((part) =>
    part.note ? layoutNote(part.note, font, headlineCol - 20) : null,
  );
  const noteSize = headlineNotes.find((note) => note)?.size ?? 7;
  const noteLines = Math.max(0, ...headlineNotes.map((note) => note?.lines.length ?? 0));
  const headlineBlock = report.headlines.length ? headlineDrop(noteLines, noteSize) : 26;
  // Internal catalog provenance / audit notes (report.sources) are never
  // printed on customer-facing PDFs.
  const footer = sourceClearance(null);
  const pillCount = reportHighlightPills(report).length;
  const fitted = fitOnePage(
    rows,
    Boolean(photo),
    headlineBlock + 16 + (pillCount ? 26 : 0),
    footer,
    font,
    bold,
    contentWidth,
  );

  const paintFooter = (target: typeof page, pageNo: number, pageCount: number) => {
    target.drawLine({
      start: { x: MARGIN, y: FOOTER_NOTE_Y + 8 },
      end: { x: PAGE_W - MARGIN, y: FOOTER_NOTE_Y + 8 },
      thickness: 0.6,
      color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
    });
    target.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 6, color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b) });
    target.drawText(reportFooterLine(pageNo, pageCount), {
      x: MARGIN,
      y: FOOTER_URL_Y + 6,
      size: 8,
      font: bold,
      color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
    });
  };

  const openPage = (continued: boolean) => {
    const target = continued ? pdf.addPage([PAGE_W, PAGE_H]) : page;
    if (continued) {
      const titleSize = 12;
      target.drawText(clip(report.title, bold, titleSize, contentWidth), {
        x: MARGIN,
        y: PAGE_H - 40,
        size: titleSize,
        font: bold,
        color: rgb(INK.r, INK.g, INK.b),
      });
      return { target, y: PAGE_H - 64 };
    }

    target.drawRectangle({
      x: 0,
      y: PAGE_H - 78,
      width: PAGE_W,
      height: 78,
      color: rgb(NAVY.r, NAVY.g, NAVY.b),
    });
    target.drawRectangle({
      x: 0,
      y: PAGE_H - 82,
      width: PAGE_W,
      height: 4,
      color: rgb(0.49, 0.66, 0.95),
    });
    let x = MARGIN;
    if (logo) {
      const mark = 52;
      target.drawImage(logo, {
        x,
        y: PAGE_H - 78 + (78 - mark) / 2,
        width: mark,
        height: mark,
      });
      x += mark + 12;
    }
    target.drawText("RvFOX", {
      x,
      y: PAGE_H - 40,
      size: 20,
      font: bold,
      color: rgb(1, 1, 1),
    });
    target.drawText(report.eyebrow, {
      x,
      y: PAGE_H - 58,
      size: 9,
      font,
      color: rgb(WHITE.r, WHITE.g, WHITE.b),
    });
    const date = report.generatedLabel;
    const dateW = font.widthOfTextAtSize(date, 9);
    target.drawText(date, {
      x: PAGE_W - MARGIN - dateW,
      y: PAGE_H - 46,
      size: 9,
      font,
      color: rgb(WHITE.r, WHITE.g, WHITE.b),
    });

    target.drawRectangle({
      x: 0,
      y: PAGE_H - 78 - 30,
      width: PAGE_W,
      height: 30,
      color: rgb(TINT.r, TINT.g, TINT.b),
    });
    let y = PAGE_H - 98;
    const titleSize = report.title.length > 42 ? 13 : 15;
    target.drawText(clip(report.title, bold, titleSize, contentWidth), {
      x: MARGIN,
      y,
      size: titleSize,
      font: bold,
      color: rgb(INK.r, INK.g, INK.b),
    });
    y -= 18;

    y -= 10;
    if (report.headlines.length) {
      const headSize = fitted.size < 8 ? 9 : 10;
      const cardH = headlineBlock + 6;
      headlineParts.forEach((_, i) => {
        target.drawRectangle({
          x: MARGIN + headlineCol * i + (i === 0 ? 0 : 3),
          y: y - cardH + 14,
          width: headlineCol - (headlineParts.length > 1 ? 6 : 0),
          height: cardH,
          color: rgb(WHITE.r, WHITE.g, WHITE.b),
          borderColor: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
          borderWidth: 0.8,
        });
      });
      headlineParts.forEach((item, i) => {
        const hx = MARGIN + headlineCol * i + 8;
        target.drawText(item.label.toUpperCase(), {
          x: hx,
          y,
          size: 7,
          font: bold,
          color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
        });
        target.drawText(clip(item.value, bold, headSize, headlineCol - 20), {
          x: hx,
          y: y - 12,
          size: headSize,
          font: bold,
          color: rgb(INK.r, INK.g, INK.b),
        });
        const note = headlineNotes[i];
        if (!note) return;
        note.lines.forEach((line, lineIndex) => {
          target.drawText(line, {
            x: hx,
            y: y - 24 - lineIndex * (note.size + 2),
            size: note.size,
            font,
            color: rgb(INK.r, INK.g, INK.b),
          });
        });
      });
      y -= headlineBlock + 6;
    }

    const pills = reportHighlightPills(report);
    if (pills.length) {
      y -= 4;
      let px = MARGIN;
      for (const pill of pills) {
        const label = pill.label.toUpperCase();
        const value = pill.value;
        const labelW = bold.widthOfTextAtSize(label, 6.5);
        const w = labelW + font.widthOfTextAtSize(value, 8) + 20;
        if (px + w > PAGE_W - MARGIN) break;
        const h0 = 17;
        const r = h0 / 2;
        const top = y + 4;
        const d = [
          `M ${r} 0`,
          `L ${w - r} 0`,
          `Q ${w} 0 ${w} ${r}`,
          `L ${w} ${h0 - r}`,
          `Q ${w} ${h0} ${w - r} ${h0}`,
          `L ${r} ${h0}`,
          `Q 0 ${h0} 0 ${h0 - r}`,
          `L 0 ${r}`,
          `Q 0 0 ${r} 0`,
          "Z",
        ].join(" ");
        target.drawSvgPath(d, {
          x: px,
          y: top,
          color: rgb(TINT_STRONG.r, TINT_STRONG.g, TINT_STRONG.b),
          borderColor: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
          borderWidth: 0.8,
        });
        target.drawText(label, { x: px + 8, y: y - 8, size: 6.5, font: bold, color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b) });
        target.drawText(value, {
          x: px + 12 + labelW,
          y: y - 8.5,
          size: 8,
          font: bold,
          color: rgb(INK.r, INK.g, INK.b),
        });
        px += w + 6;
      }
      y -= 22;
    }
    if (photo && fitted.photoH > 0) {
      const maxW = PAGE_W - MARGIN * 2;
      const boxH = fitted.photoH;
      const scale = Math.max(maxW / photo.width, boxH / photo.height);
      const w = photo.width * scale;
      const h = photo.height * scale;
      target.pushOperators(
        pushGraphicsState(),
        rectangle(MARGIN, y - boxH, maxW, boxH),
        clipPath(),
        endPath(),
      );
      target.drawImage(photo, {
        x: MARGIN + (maxW - w) / 2,
        y: y - boxH + (boxH - h) / 2,
        width: w,
        height: h,
      });
      target.pushOperators(popGraphicsState());
      y -= boxH + 8;
    }
    return { target, y };
  };

  let current = openPage(false);
  const rowH = fitted.size + 3.2;
  const placeLine = (kind: "head" | "row") => {
    const step = itemAdvance(kind, rowH);
    const broke = current.y - step.baselineDrop < footer;
    if (broke) current = openPage(true);
    current.y -= step.baselineDrop;
    return broke;
  };
  for (const item of rows) {
    if (item.kind === "head") {
      current.y -= HEAD_GAP;
      placeLine("head");
      current.target.drawRectangle({
        x: MARGIN,
        y: current.y - 4,
        width: contentWidth,
        height: fitted.size + 7,
        color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
      });
      current.target.drawText(item.text.toUpperCase(), {
        x: MARGIN + ROW_PAD,
        y: current.y,
        size: fitted.size,
        font: bold,
        color: rgb(WHITE.r, WHITE.g, WHITE.b),
      });
      current.y -=
        itemAdvance("head", rowH).after - itemAdvance("head", rowH).baselineDrop + HEAD_GAP;
      continue;
    }
    const labelW = font.widthOfTextAtSize(item.label, fitted.size);
    const valueWidth = Math.max(120, contentWidth - labelW - 18 - ROW_PAD * 2);
    const lines = wrapPdfValue(item.value, bold, fitted.size, valueWidth);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const broke = placeLine("row");
      const stepH = itemAdvance("row", rowH).after;
      current.target.drawRectangle({
        x: MARGIN,
        y: current.y - (stepH - fitted.size) - 1,
        width: contentWidth,
        height: stepH,
        color: item.zebra % 2 === 1 ? rgb(TINT.r, TINT.g, TINT.b) : rgb(WHITE.r, WHITE.g, WHITE.b),
        borderColor: rgb(BORDER.r, BORDER.g, BORDER.b),
        borderWidth: 0.4,
      });
      if (lineIndex === 0 || broke) {
        current.target.drawText(clip(item.label, font, fitted.size, 250), {
          x: MARGIN + ROW_PAD,
          y: current.y,
          size: fitted.size,
          font,
          color: rgb(SAPPHIRE.r, SAPPHIRE.g, SAPPHIRE.b),
        });
      }
      const value = lines[lineIndex] ?? "";
      const vw = bold.widthOfTextAtSize(value, fitted.size);
      current.target.drawText(value, {
        x: PAGE_W - MARGIN - ROW_PAD - vw,
        y: current.y,
        size: fitted.size,
        font: bold,
        color: rgb(INK.r, INK.g, INK.b),
      });
      const step = itemAdvance("row", rowH);
      current.y -= step.after - step.baselineDrop;
    }
  }
  const pages = pdf.getPages();
  pages.forEach((target, index) => paintFooter(target, index + 1, pages.length));

  pdf.setTitle(report.title + " - RvFOX Vehicle Report");
  pdf.setSubject("RvFOX Vehicle Report");
  pdf.setCreator("RvFOX");
  pdf.setProducer("RvFOX");
  return pdf.save();
}

/** Baseline drop before the line, then the full step to the next line. */
const ROW_PAD = 8;
const HEAD_GAP = 3;

function itemAdvance(kind: "head" | "row", rowH: number): { baselineDrop: number; after: number } {
  if (kind === "head") return { baselineDrop: 2, after: 2 + rowH };
  return { baselineDrop: 0, after: rowH };
}

/** Shrink the photo and type so a normal report stays on one page, above the footer. */
function fitOnePage(
  rows: readonly { kind: "head" | "row"; label?: string; value?: string }[],
  hasPhoto: boolean,
  headlineBlock: number,
  footer: number,
  font: PdfFont,
  bold: PdfFont,
  contentWidth: number,
): { size: number; photoH: number } {
  const fits = (size: number, photoH: number) => {
    let y = PAGE_H - 98 - 18 - headlineBlock;
    if (photoH > 0) y -= photoH + 8;
    const rowH = size + 3.2;
    for (const item of rows) {
      if (item.kind === "head") y -= 6;
      const lineCount =
        item.kind === "head"
          ? 1
          : wrapPdfValue(
              item.value || "",
              bold,
              size,
              Math.max(120, contentWidth - font.widthOfTextAtSize(item.label || "", size) - 18 - ROW_PAD * 2),
            ).length;
      for (let line = 0; line < lineCount; line += 1) {
        const step = itemAdvance(item.kind, rowH);
        if (y - step.baselineDrop < footer) return false;
        y -= step.after + (item.kind === "head" ? HEAD_GAP * 2 : 0);
      }
    }
    return true;
  };
  let size = 9;
  let photoH = hasPhoto ? 108 : 0;
  while (!fits(size, photoH) && photoH > 72) photoH -= 6;
  while (!fits(size, photoH) && size > 7) size -= 0.5;
  while (!fits(size, photoH) && photoH > 0) photoH -= 6;
  while (!fits(size, photoH) && size > 6.5) size -= 0.25;
  return { size, photoH };
}

/** Label baseline to the next section. A note under the figure needs more than 26. */
function headlineDrop(noteLines: number, noteSize: number): number {
  if (noteLines <= 0) return 26;
  const lastNote = 24 + (noteLines - 1) * (noteSize + 2);
  return lastNote + 12;
}

/** One smaller line when it fits; otherwise a second line, then a slight shrink. */
function layoutNote(text: string, font: PdfFont, maxWidth: number): Wrapped {
  const clean = text.replace(/\s+/g, " ").trim();
  for (let size = 7; size >= 6; size -= 0.25) {
    if (font.widthOfTextAtSize(clean, size) <= maxWidth) return { lines: [clean], size };
  }
  return layoutWrapped(clean, font, 7, maxWidth, 2, 6);
}

/**
 * Keep every word. Prefer the starting size, then shrink until the words
 * fit on `maxLines`.
 */
function layoutWrapped(
  text: string,
  font: PdfFont,
  size: number,
  maxWidth: number,
  maxLines: number,
  minSize: number,
): Wrapped {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return { lines: [], size };
  let next = size;
  while (next >= minSize - 0.01) {
    const lines = packWords(words, font, next, maxWidth, maxLines);
    if (lines) return { lines, size: next };
    next -= 0.25;
  }
  return { lines: words, size: minSize };
}

function packWords(
  words: string[],
  font: PdfFont,
  size: number,
  maxWidth: number,
  maxLines: number,
): string[] | null {
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (font.widthOfTextAtSize(word, size) > maxWidth) return null;
    const trial = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(trial, size) <= maxWidth) {
      current = trial;
      continue;
    }
    if (lines.length + 1 >= maxLines) return null;
    lines.push(current);
    current = word;
  }
  if (current) lines.push(current);
  return lines;
}

/** Body text must stop above the footer note, URL, and any source lines. */
function sourceClearance(layout: Wrapped | null): number {
  if (!layout || layout.lines.length === 0) return BODY_FLOOR;
  const lineH = layout.size + 2.5;
  const top = FOOTER_NOTE_Y + 16 + (layout.lines.length - 1) * lineH;
  return Math.max(BODY_FLOOR, top + layout.size + 10);
}

/** Full value, wrapped beside the label. Short values stay one line. */
function wrapPdfValue(
  text: string,
  font: PdfFont,
  size: number,
  maxWidth: number,
): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return [clean];
  const lines: string[] = [];
  let current = "";
  const push = (token: string) => {
    const trial = current ? `${current} ${token}` : token;
    if (font.widthOfTextAtSize(trial, size) <= maxWidth) {
      current = trial;
      return;
    }
    if (current) lines.push(current);
    current = token;
  };
  for (const word of clean.split(" ")) {
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      push(word);
      continue;
    }
    let rest = word;
    while (rest) {
      let take = rest.length;
      while (take > 1 && font.widthOfTextAtSize(rest.slice(0, take), size) > maxWidth) take -= 1;
      push(rest.slice(0, take));
      rest = rest.slice(take);
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [clean];
}

function clip(
  text: string,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  size: number,
  max: number,
): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (font.widthOfTextAtSize(clean, size) <= max) return clean;
  let out = clean;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > max) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export function shareReportPdfName(report: ShareReport): string {
  const slug = report.title.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-") || "RvFOX";
  return `${slug}.pdf`;
}
