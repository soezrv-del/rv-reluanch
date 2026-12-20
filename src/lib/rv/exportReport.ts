/**
 * Export / PDF for Vehicle History + Compare.
 *
 * Hybrid design: RvFOX Pro clean paper + CARFAX-style value summary.
 * Bold typography, formal snapshot, blue section system.
 * Brand: RvFOX Pro only — never Carfax trademarks.
 */

import { Capacitor } from "@capacitor/core";
import {
  REPORT_CONTACT_KICKER,
  REPORT_CONTACT_MONOGRAM,
  REPORT_CONTACT_NAME,
  REPORT_CONTACT_PHONE,
  REPORT_CONTACT_TEL,
} from "./reportContact";
import { buildReportPdf, extractReportBlocks } from "./reportPdf";

export type ExportResult =
  | { ok: true; method: "print" | "share" | "download" | "preview" | "pdf" }
  | { ok: false; error: string };

export type ReportExportMeta = {
  year?: string;
  make?: string;
  model?: string;
  floorplan?: string;
  tradeIn?: string;
  retailLow?: string;
  retailHigh?: string;
  rating?: string;
  type?: string;
  recallCount?: number;
  reportId?: string;
  preparedFor?: string;
  factors?: Array<{ label: string; positive: boolean }>;
  length?: string;
  slideouts?: string;
  sleeps?: string;
  tradeCappedAtRetailLow?: boolean;
  strengths?: string[];
  lifestyle?: string;
};

function isNative() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isIOS() {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;");
}

function sanitizeClone(root: HTMLElement): HTMLElement {
  const clone = root.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll(
      "script, iframe, video, audio, [data-no-export], .print\\:hidden",
    )
    .forEach((n) => n.remove());

  clone.querySelectorAll("*").forEach((node) => {
    const el = node as HTMLElement;
    if (!el.className || typeof el.className !== "string") return;
    el.className = el.className
      .replace(/\bflex-col-reverse\b/g, "flex-col")
      .replace(/\bflex-row-reverse\b/g, "flex-row");
  });

  clone.querySelectorAll("img").forEach((img) => {
    const el = img as HTMLImageElement;
    const cls = el.className || "";
    if (
      cls.includes("absolute") &&
      (cls.includes("inset-0") || cls.includes("object-cover"))
    ) {
      el.remove();
    }
  });

  clone
    .querySelectorAll("button, input, select, textarea, a[href='#']")
    .forEach((n) => {
      const t = (n.textContent || "").trim();
      if (
        t &&
        t.length < 80 &&
        !/retry|search|finance|pdf|save|back|compare|ask/i.test(t)
      ) {
        const span = clone.ownerDocument!.createElement("span");
        span.className = "chip-export";
        // Keep a space between nested lines (e.g. "COACH 1" / "2026 DRV")
        // so exported text doesn't glue together.
        const parts: string[] = [];
        const collect = (node: Node) => {
          if (node.nodeType === 3) {
            const v = (node.nodeValue || "").trim();
            if (v) parts.push(v);
            return;
          }
          node.childNodes.forEach(collect);
        };
        collect(n);
        span.textContent = parts.length ? parts.join(" ") : t;
        n.replaceWith(span);
      } else {
        n.remove();
      }
    });

  return clone;
}

function buildStandaloneHtml(opts: {
  title: string;
  subtitle: string;
  bodyHtml: string;
  meta?: ReportExportMeta;
}): string {
  const { title, subtitle, bodyHtml, meta = {} } = opts;
  const issued = new Date().toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const issuedTime = new Date().toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const vehicleLine = [meta.year, meta.make, meta.model]
    .filter(Boolean)
    .join(" ");
  const tradeIn = meta.tradeIn || "—";
  const retailLow = meta.retailLow || "—";
  const retailHigh = meta.retailHigh || "—";
  const tradeCapped = Boolean(meta.tradeCappedAtRetailLow);
  const lifestyle = (meta.lifestyle || "").trim();
  const strengths = (meta.strengths || []).map((s) => s.trim()).filter(Boolean);
  const rating = meta.rating || "—";
  const reportId = meta.reportId || "RVF-REPORT";
  const preparedFor = meta.preparedFor || "Client";
  const type = meta.type || "Motorhome";
  const recallCount = meta.recallCount ?? 0;
  const floorplan = meta.floorplan || "";

  const defaultFactors: Array<{ label: string; positive: boolean }> = [
    { label: "Service history when documented", positive: true },
    { label: "Personal / private ownership pattern", positive: true },
    {
      label:
        recallCount > 0
          ? `${recallCount} active NHTSA recall${recallCount === 1 ? "" : "s"}`
          : "No open NHTSA recalls found",
      positive: recallCount === 0,
    },
    { label: "Age, roof seals, tires, chassis service gaps", positive: false },
  ];
  const factors =
    meta.factors && meta.factors.length ? meta.factors : defaultFactors;

  const factorRows = factors
    .map((f) => {
      const cls = f.positive ? "up" : "down";
      const arrow = f.positive ? "↑" : "↓";
      return `<div class="factor ${cls}"><span class="factor-ico">${arrow}</span><span class="factor-label">${escapeHtml(f.label)}</span></div>`;
    })
    .join("");

  const snapRecalls =
    recallCount > 0
      ? `<div class="snap-row warn"><span class="snap-ico">!</span><strong>${recallCount} open recall${recallCount === 1 ? "" : "s"}</strong> on year/make/model</div>`
      : `<div class="snap-row ok"><span class="snap-ico">✓</span><strong>No open recalls</strong> found for this lineup</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --ink: #0b1220;
    --muted: #4b5568;
    --line: #d7e3f2;
    --line-strong: #b8cce3;
    --paper: #ffffff;
    --soft: #f4f8fc;
    --blue: #1d6fbf;
    --blue-deep: #0e4f8f;
    --blue-soft: #e8f2fc;
    --red: #c81e1e;
    --green: #0f7a4a;
    --amber: #b45309;
    --navy: #0b1b33;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    font-family: "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ink);
    background: #e6eef7;
    font-weight: 600;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  strong, b, h1, h2, h3, th, .bold { font-weight: 800 !important; }

  .bar {
    position: sticky; top: 0; z-index: 50;
    display: flex; gap: 8px; flex-wrap: wrap; align-items: center;
    padding: 12px 16px; padding-top: max(12px, env(safe-area-inset-top));
    background: var(--navy); color: #fff; font-weight: 700;
  }
  .bar button {
    appearance: none; border: 0; border-radius: 999px;
    padding: 11px 16px; font-weight: 800; font-size: 13px; cursor: pointer;
  }
  .bar .primary { background: #3b9eff; color: #041018; }
  .bar .secondary { background: rgba(255,255,255,.14); color: #fff; }

  .sheet {
    max-width: 860px; margin: 0 auto;
    background: var(--paper);
    box-shadow: 0 10px 40px rgba(11, 27, 51, 0.14);
    min-height: 100vh;
  }
  .pad { padding: 0 22px 28px; }

  /* ── Brand header (RvFOX Pro) ── */
  .tophead {
    display: grid; grid-template-columns: 1.2fr 1fr;
    gap: 12px; padding: 22px 22px 14px;
    border-bottom: 2px solid var(--line);
  }
  @media (max-width: 640px) { .tophead { grid-template-columns: 1fr; } }
  .brand-word {
    font-size: 28px; font-weight: 900; letter-spacing: -0.02em;
    color: var(--ink); line-height: 1;
  }
  .brand-word span { color: var(--blue); }
  .tagline {
    margin-top: 4px; font-size: 11px; font-weight: 900;
    letter-spacing: 0.14em; color: var(--red); text-transform: uppercase;
  }
  .doc-label {
    margin-top: 8px; font-size: 10px; font-weight: 800;
    letter-spacing: 0.18em; color: #6b7c90; text-transform: uppercase;
  }
  .meta-right { text-align: right; }
  @media (max-width: 640px) { .meta-right { text-align: left; } }
  .meta-right .rid {
    font-size: 11px; font-weight: 800; color: #5b6b7c; letter-spacing: 0.04em;
  }
  .meta-right .date {
    margin-top: 2px; font-size: 12px; font-weight: 700; color: var(--ink);
  }
  .verified {
    display: inline-block; margin-top: 8px;
    font-size: 10px; font-weight: 800; color: var(--green);
    letter-spacing: 0.04em;
  }

  /* Prepared strip */
  .prepared {
    display: grid; grid-template-columns: 1fr 1fr;
    gap: 10px; padding: 12px 22px 16px;
    border-bottom: 1px solid var(--line);
    background: linear-gradient(180deg, #fbfcfe, #f3f7fb);
  }
  @media (max-width: 640px) { .prepared { grid-template-columns: 1fr; } }
  .prep-label {
    font-size: 9px; font-weight: 900; letter-spacing: 0.16em;
    color: #6b7c90; text-transform: uppercase;
  }
  .prep-value {
    margin-top: 2px; font-size: 16px; font-weight: 900; color: var(--ink);
  }
  .prep-sub {
    margin-top: 2px; font-size: 11px; font-weight: 700; color: #5b6b7c;
  }

  /* ── CARFAX-style value band ── */
  .value-band {
    display: grid; grid-template-columns: 0.95fr 1.25fr;
    margin: 0 22px 16px;
    border: 2px solid var(--ink);
    background: #fff;
  }
  @media (max-width: 640px) { .value-band { grid-template-columns: 1fr; margin: 0 14px 14px; } }
  .value-left {
    padding: 16px 18px;
    border-right: 2px solid var(--ink);
    background: #fafbfc;
  }
  @media (max-width: 640px) { .value-left { border-right: 0; border-bottom: 2px solid var(--ink); } }
  .value-kicker {
    font-size: 10px; font-weight: 900; letter-spacing: 0.12em;
    text-transform: uppercase; color: #5b6b7c;
  }
  .value-amount {
    margin-top: 6px; font-size: 30px; font-weight: 900;
    color: var(--ink); letter-spacing: -0.02em; line-height: 1;
  }
  .value-range {
    margin-top: 8px; font-size: 12px; font-weight: 800; color: var(--blue-deep);
  }
  .value-note {
    margin-top: 6px; font-size: 11px; font-weight: 700; color: #5b6b7c;
  }
  .value-right { padding: 14px 16px; }
  .value-right h2 {
    margin: 0 0 10px; font-size: 11px; font-weight: 900;
    letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink);
  }
  .factor {
    display: flex; align-items: center; gap: 8px;
    padding: 4px 0; font-size: 12px; font-weight: 800;
  }
  .factor-ico {
    width: 20px; height: 20px; border-radius: 50%;
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 11px; font-weight: 900; flex-shrink: 0;
  }
  .factor.up .factor-ico { background: #e8f8ef; color: var(--green); }
  .factor.down .factor-ico { background: #fdecec; color: var(--red); }
  .factor.up .factor-label { color: var(--ink); }
  .factor.down .factor-label { color: var(--ink); }

  /* Snapshot panel (CARFAX list style) */
  .snapshot {
    margin: 0 22px 18px;
    border: 1.5px solid var(--line-strong);
    border-radius: 10px;
    overflow: hidden;
    background: #fff;
  }
  .snapshot-head {
    display: flex; justify-content: space-between; align-items: center;
    gap: 10px; flex-wrap: wrap;
    padding: 12px 14px;
    background: var(--navy); color: #fff;
  }
  .snapshot-head .sh-title {
    font-size: 14px; font-weight: 900; letter-spacing: 0.02em;
  }
  .snapshot-head .sh-badge {
    font-size: 10px; font-weight: 900; letter-spacing: 0.08em;
    padding: 4px 8px; border-radius: 999px;
    background: #3b9eff; color: #041018;
  }
  .snap-vehicle {
    padding: 12px 14px; border-bottom: 1px solid var(--line);
    display: grid; grid-template-columns: 1.2fr 1fr; gap: 10px;
  }
  @media (max-width: 640px) { .snap-vehicle { grid-template-columns: 1fr; } }
  .snap-name {
    font-size: 18px; font-weight: 900; color: var(--ink); line-height: 1.15;
  }
  .snap-sub {
    margin-top: 3px; font-size: 12px; font-weight: 700; color: #4b5568;
  }
  .snap-rating {
    text-align: right;
  }
  @media (max-width: 640px) { .snap-rating { text-align: left; } }
  .snap-rating .num {
    font-size: 28px; font-weight: 900; color: var(--blue); line-height: 1;
  }
  .snap-rating .lbl {
    font-size: 10px; font-weight: 900; letter-spacing: 0.12em;
    color: #6b7c90; text-transform: uppercase;
  }
  .snap-list { padding: 4px 0; }
  .snap-row {
    display: flex; align-items: center; gap: 10px;
    padding: 9px 14px; border-top: 1px solid var(--line);
    font-size: 12.5px; font-weight: 700;
  }
  .snap-row strong { font-weight: 900; }
  .snap-ico {
    width: 22px; height: 22px; border-radius: 6px;
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 900; flex-shrink: 0;
    background: var(--soft); color: var(--blue-deep);
  }
  .snap-row.warn .snap-ico { background: #fdecec; color: var(--red); }
  .snap-row.ok .snap-ico { background: #e8f8ef; color: var(--green); }

  /* Market triple */
  .market-grid {
    display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px;
    margin: 0 22px 18px;
  }
  @media (max-width: 640px) { .market-grid { grid-template-columns: 1fr; margin: 0 14px 14px; } }
  .m-card {
    border: 1.5px solid var(--line-strong); border-radius: 10px;
    padding: 12px 12px 14px; background: #fff; text-align: center;
  }
  .m-card .m-label {
    font-size: 10px; font-weight: 900; letter-spacing: 0.12em;
    text-transform: uppercase;
  }
  .m-card.trade .m-label { color: var(--red); }
  .m-card.low .m-label { color: var(--blue); }
  .m-card.high .m-label { color: var(--blue-deep); }
  .m-card .m-val {
    margin-top: 6px; font-size: 22px; font-weight: 900; color: var(--ink);
    letter-spacing: -0.02em;
  }
  .m-card .m-sub {
    margin-top: 4px; font-size: 11px; font-weight: 700; color: #6b7c90;
  }

  /* Body / cloned report */
  .body { padding: 0 22px 8px; }
  #report-root {
    color: var(--ink) !important;
    font-weight: 700 !important;
  }
  #report-root, #report-root * {
    box-shadow: none !important;
    text-shadow: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  #report-root [class*="pointer-events-none"][class*="absolute"],
  #report-root [class*="absolute"][class*="inset-0"] {
    display: none !important;
  }
  #report-root img {
    max-width: 120px; height: auto; border-radius: 6px;
    border: 1px solid var(--line);
  }
  #report-root section,
  #report-root [class*="glass"],
  #report-root [class*="rounded-"][class*="border"],
  #report-root [class*="rounded-2xl"],
  #report-root [class*="rounded-\\["] {
    background: #fff !important;
    border: 1.5px solid var(--line) !important;
    border-radius: 12px !important;
    color: var(--ink) !important;
    margin: 0 0 14px !important;
    padding: 14px 16px !important;
    overflow: visible !important;
    page-break-inside: avoid;
    font-weight: 700 !important;
  }
  #report-root section > p:first-child,
  #report-root [class*="tracking"][class*="font-bold"]:first-child,
  #report-root h2, #report-root h3 {
    font-size: 12px !important; font-weight: 900 !important;
    letter-spacing: 0.12em !important; text-transform: uppercase !important;
    color: var(--blue-deep) !important;
    border-bottom: 2px solid var(--blue) !important;
    padding-bottom: 6px !important; margin: 0 0 12px !important;
    background: transparent !important;
  }
  #report-root h1 {
    font-size: 22px !important; font-weight: 900 !important;
    color: var(--ink) !important; margin: 0 !important;
  }
  #report-root, #report-root p, #report-root span, #report-root li, #report-root div {
    color: var(--ink) !important;
    font-weight: 700 !important;
  }
  #report-root [class*="text-white"],
  #report-root [class*="text-white\\/"] { color: var(--ink) !important; }
  #report-root [class*="text-sky"],
  #report-root [class*="text-blue"] { color: var(--blue-deep) !important; font-weight: 800 !important; }
  #report-root [class*="text-ruby"],
  #report-root [class*="text-red"] { color: var(--red) !important; font-weight: 800 !important; }
  #report-root [class*="text-emerald"],
  #report-root [class*="text-green"] { color: var(--green) !important; font-weight: 800 !important; }
  #report-root [class*="text-amber"],
  #report-root [class*="text-gold"],
  #report-root [class*="text-gold-bright"] { color: var(--amber) !important; font-weight: 800 !important; }
  #report-root [class*="text-white\\/70"],
  #report-root [class*="text-white\\/60"],
  #report-root [class*="text-white\\/55"],
  #report-root [class*="text-white\\/80"],
  #report-root [class*="text-white\\/75"],
  #report-root [class*="text-white\\/65"],
  #report-root [class*="text-white\\/45"] { color: #4b5568 !important; font-weight: 700 !important; }

  #report-root [class*="bg-black"],
  #report-root [class*="bg-white\\/"],
  #report-root [class*="bg-emerald"],
  #report-root [class*="bg-ruby"],
  #report-root [class*="bg-sky"],
  #report-root [class*="bg-gold"],
  #report-root [class*="bg-blue"],
  #report-root [class*="bg-green"],
  #report-root [class*="bg-amber"] {
    background: transparent !important;
    border-color: var(--line) !important;
  }
  #report-root [class*="grid"] { display: grid !important; gap: 8px !important; }
  #report-root [class*="grid-cols-2"] { grid-template-columns: 1fr 1fr !important; }
  #report-root [class*="grid-cols-3"] { grid-template-columns: 1fr 1fr 1fr !important; }
  #report-root [class*="grid-cols-4"] { grid-template-columns: 1fr 1fr 1fr 1fr !important; }
  #report-root .chip-export,
  #report-root [class*="rounded-full"] {
    display: inline-flex !important;
    font-size: 10px !important; font-weight: 900 !important;
    letter-spacing: 0.04em !important;
    padding: 4px 9px !important; border-radius: 999px !important;
    border: 1.5px solid var(--line-strong) !important;
    background: var(--blue-soft) !important; color: var(--blue-deep) !important;
    margin: 2px !important;
  }
  #report-root .hidden,
  #report-root .print\\:hidden,
  #report-root [class~="hidden"] { display: none !important; }
  #report-root [class*="space-y"] > * + * { margin-top: 8px !important; }
  #report-root [class*="flex"] {
    display: flex !important; flex-wrap: wrap; gap: 6px; font-weight: 700 !important;
  }
  #report-root [class*="flex-col"] { flex-direction: column !important; }
  #report-root [class*="items-center"] { align-items: center !important; }
  #report-root [class*="justify-between"] { justify-content: space-between !important; }
  #report-root [class*="border-emerald"],
  #report-root [class*="bg-emerald"] {
    background: #e8f8ef !important;
    border: 1px solid #b6e4cf !important;
    color: var(--green) !important;
    border-radius: 8px !important;
    font-weight: 800 !important;
  }
  #report-root svg { width: 12px !important; height: 12px !important; }

  /* Legal */
  .legal {
    margin: 10px 22px 0;
    padding: 14px 16px;
    border: 1.5px solid var(--line-strong);
    border-radius: 10px;
    background: var(--soft);
  }
  .legal h3 {
    margin: 0 0 8px; font-size: 11px; font-weight: 900;
    letter-spacing: 0.14em; text-transform: uppercase; color: var(--navy);
  }
  .legal p {
    margin: 0 0 6px; font-size: 11px; line-height: 1.5;
    color: #4b5568; font-weight: 700;
  }
  .legal p:last-child { margin-bottom: 0; }

  .report-foot {
    margin-top: 20px;
    background: #fff;
  }
  .foot-cap { height: 6px; background: var(--navy); }
  .foot-card {
    display: grid; grid-template-columns: 1fr auto;
    gap: 16px 28px; align-items: center;
    padding: 20px 22px 18px;
    background: linear-gradient(180deg, #f8fbfe, #eef4fa);
    border-bottom: 1px solid var(--line);
  }
  @media (max-width: 640px) {
    .foot-card { grid-template-columns: 1fr; padding: 18px 16px 16px; }
    .foot-brand { text-align: left; }
  }
  .foot-who { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .foot-mono {
    width: 48px; height: 48px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    background: var(--navy); color: #fff;
    font-size: 15px; font-weight: 900; letter-spacing: 0.08em;
    border-radius: 10px;
  }
  .foot-kicker {
    font-size: 9px; font-weight: 900; letter-spacing: 0.2em;
    text-transform: uppercase; color: var(--blue);
  }
  .foot-name {
    margin-top: 2px;
    font-size: 24px; font-weight: 900; letter-spacing: -0.03em;
    line-height: 1.05; color: var(--ink);
  }
  .foot-phone {
    display: inline-block; margin-top: 6px;
    font-size: 15px; font-weight: 800; color: var(--blue-deep);
    text-decoration: none; letter-spacing: 0.01em;
    border-bottom: 2px solid var(--blue); padding-bottom: 1px;
  }
  .foot-brand { text-align: right; }
  .foot-word {
    font-size: 22px; font-weight: 900; letter-spacing: -0.02em;
    color: var(--ink); line-height: 1;
  }
  .foot-word span { color: var(--blue); }
  .foot-tag {
    margin-top: 5px; font-size: 10px; font-weight: 900;
    letter-spacing: 0.14em; color: var(--red); text-transform: uppercase;
  }
  .foot-bar {
    display: flex; justify-content: space-between; align-items: center;
    gap: 10px; flex-wrap: wrap;
    padding: 11px 22px 14px;
    background: var(--navy);
    font-size: 10px; font-weight: 800; letter-spacing: 0.06em;
    text-transform: uppercase; color: rgba(255,255,255,0.7);
  }
  .foot-bar strong {
    color: #7ec4ff; font-weight: 900; letter-spacing: 0.04em;
    text-transform: none;
  }

  @media print {
    body { background: #fff; }
    .bar { display: none !important; }
    .sheet { max-width: none; box-shadow: none; min-height: 0; }
    @page { size: letter; margin: 0.42in 0.48in; }
    .value-band, .snapshot, .market-grid, .legal, section, .report-foot { break-inside: avoid; }
  }
</style>
</head>
<body>
  <div class="bar">
    <button type="button" class="primary" onclick="try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:'rvfax-export-print'},'*');return}}catch(e){}window.scrollTo(0,0);setTimeout(function(){window.print()},100)">Save as PDF / Print</button>
    <button type="button" class="secondary" onclick="try{window.parent.postMessage({type:'rvfax-export-close'},'*')}catch(e){};try{window.close()}catch(e){}">Close</button>
  </div>
  <div class="sheet">
    <header class="tophead">
      <div>
        <div class="brand-word">Rv<span>FOX</span> Pro</div>
        <div class="tagline">Know Before You Buy</div>
        <div class="doc-label">Vehicle History Report</div>
      </div>
      <div class="meta-right">
        <div class="rid">REPORT: ${escapeHtml(reportId)}</div>
        <div class="date">${escapeHtml(issued)}</div>
        <div class="verified">Verified & True · RvFOX Pro</div>
      </div>
    </header>

    <div class="prepared">
      <div>
        <div class="prep-label">Prepared for</div>
        <div class="prep-value">${escapeHtml(preparedFor)}</div>
      </div>
      <div>
        <div class="prep-label">Subject vehicle</div>
        <div class="prep-value">${escapeHtml(vehicleLine || title)}</div>
        <div class="prep-sub">Generated ${escapeHtml(issuedTime)}${floorplan ? " · Floorplan " + escapeHtml(floorplan) : ""}</div>
      </div>
    </div>

    <!-- CARFAX-style value + factors -->
    <div class="value-band">
      <div class="value-left">
        <div class="value-kicker">RvFOX Retail Perspective</div>
        <div class="value-amount">${escapeHtml(retailHigh !== "—" ? retailHigh : retailLow)}</div>
        <div class="value-range">Range ${escapeHtml(retailLow)} – ${escapeHtml(retailHigh)}</div>
        <div class="value-note">${
          tradeCapped
            ? `Trade-in ${escapeHtml(tradeIn)} is capped at retail low — not a usable lot figure above the floor`
            : `Trade-in est. ${escapeHtml(tradeIn)} · Confirm with PPI & door sticker`
        }</div>
      </div>
      <div class="value-right">
        <h2>History events affecting this coach's value</h2>
        ${factorRows}
      </div>
    </div>

    <!-- CARFAX-style snapshot -->
    <div class="snapshot">
      <div class="snapshot-head">
        <div class="sh-title">Vehicle History Snapshot</div>
        <div class="sh-badge">RvFOX PRO</div>
      </div>
      <div class="snap-vehicle">
        <div>
          <div class="snap-name">${escapeHtml(vehicleLine || title)}</div>
          <div class="snap-sub">${escapeHtml(type)}${floorplan ? " · Floorplan " + escapeHtml(floorplan) : ""}</div>
        </div>
        <div class="snap-rating">
          <div class="num">${escapeHtml(rating)}</div>
          <div class="lbl">RvFOX Rating</div>
        </div>
      </div>
      <div class="snap-list">
        ${snapRecalls}
        <div class="snap-row"><span class="snap-ico">⚙</span><strong>Service schedule</strong>&nbsp;included in this report</div>
        <div class="snap-row"><span class="snap-ico">▣</span><strong>Use / class</strong>&nbsp;${escapeHtml(type)}</div>
        <div class="snap-row"><span class="snap-ico">◆</span><strong>Market band</strong>&nbsp;${escapeHtml(retailLow)} – ${escapeHtml(retailHigh)}</div>
        <div class="snap-row"><span class="snap-ico">◎</span><strong>Data</strong>&nbsp;Catalog + Live Grok + NHTSA when available</div>
      </div>
    </div>

    <!-- Market triple (from your preferred report) -->
    <div class="market-grid">
      <div class="m-card trade">
        <div class="m-label">${tradeCapped ? "Trade-In · Capped" : "Trade-In"}</div>
        <div class="m-val">${escapeHtml(tradeIn)}</div>
        <div class="m-sub">${
          tradeCapped
            ? "Capped at retail low — desk must not treat trade = retail floor as a real offer"
            : "Dealer offer estimate"
        }</div>
      </div>
      <div class="m-card low">
        <div class="m-label">Retail Low</div>
        <div class="m-val">${escapeHtml(retailLow)}</div>
        <div class="m-sub">Private party / auction</div>
      </div>
      <div class="m-card high">
        <div class="m-label">Retail High</div>
        <div class="m-val">${escapeHtml(retailHigh)}</div>
        <div class="m-sub">Dealer asking price</div>
      </div>
    </div>

    ${
      lifestyle
        ? `<div class="legal">
      <h3>Lifestyle</h3>
      <p>${escapeHtml(lifestyle)}</p>
    </div>`
        : ""
    }
    ${
      strengths.length
        ? `<div class="legal">
      <h3>Strengths</h3>
      ${strengths.map((s) => `<p>• ${escapeHtml(s)}</p>`).join("")}
    </div>`
        : ""
    }

    <div class="body">
      <div id="report-root">${bodyHtml}</div>
    </div>

    <div class="legal">
      <h3>Disclaimer · Limited purpose</h3>
      <p>
        This <strong>RvFOX Pro Vehicle History Report</strong> is a professional decision-support
        dossier for recreational vehicles and motorhomes. It compiles catalog specifications,
        optional Live Grok enrichment, NHTSA recall queries, and market estimates. It is
        <strong>not</strong> a guarantee of condition, title accuracy, or future value.
      </p>
      <p>
        Always confirm chassis VIN, door sticker (GVWR / UVW / lengths), service records, and a
        qualified pre-purchase inspection (PPI) before purchase. Estimates may differ from dealer
        quotes or private-party offers.
      </p>
      <p>© ${new Date().getFullYear()} RvFOX Pro · Know Before You Buy · All rights reserved.</p>
    </div>

    <footer class="report-foot">
      <div class="foot-cap"></div>
      <div class="foot-card">
        <div class="foot-who">
          <div class="foot-mono" aria-hidden="true">${escapeHtml(REPORT_CONTACT_MONOGRAM)}</div>
          <div>
            <div class="foot-kicker">${escapeHtml(REPORT_CONTACT_KICKER)}</div>
            <div class="foot-name">${escapeHtml(REPORT_CONTACT_NAME)}</div>
            <a class="foot-phone" href="tel:${REPORT_CONTACT_TEL}">${escapeHtml(REPORT_CONTACT_PHONE)}</a>
          </div>
        </div>
        <div class="foot-brand">
          <div class="foot-word">Rv<span>FOX</span> Pro</div>
          <div class="foot-tag">Know Before You Buy</div>
        </div>
      </div>
      <div class="foot-bar">
        <span>Confirm door sticker · PPI · lender</span>
        <span><strong>RvFOX Pro</strong> · Powered by Grok</span>
      </div>
    </footer>
  </div>
  <script>
    (function(){
      try {
        window.scrollTo(0,0);
        var r=document.getElementById('report-root');
        if(r){
          r.querySelectorAll('*').forEach(function(el){
            if(!el.style) return;
            el.style.height='auto'; el.style.maxHeight='none'; el.style.overflow='visible';
            el.style.fontWeight = el.style.fontWeight || '';
          });
        }
      } catch(e){}
    })();
  </script>
</body>
</html>`;
}

async function shareFile(
  filename: string,
  html: string,
  title: string,
): Promise<boolean> {
  try {
    const file = new File([html], filename, { type: "text/html" });
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title, text: title });
      return true;
    }
    if (nav.share) {
      await nav.share({ title, text: title });
      return true;
    }
  } catch (e) {
    if (e instanceof Error && /Abort|cancel/i.test(e.message)) return true;
  }
  return false;
}

function downloadBlob(filename: string, html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1500);
}

type PreviewPdf = {
  /** Resolves to the prepared PDF file (built ahead of the tap). */
  file: Promise<File | null>;
  filename: string;
  title: string;
};

/**
 * Only a real user dismissal of the share sheet counts as "cancelled".
 * WebKit rejects with AbortError when the sheet is dismissed. NotAllowedError
 * (lost tap activation, policy) and InvalidStateError are failures and must
 * fall through to a visible fallback instead of being swallowed.
 */
export function isShareAbort(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const name = "name" in e ? String((e as { name: unknown }).name) : "";
  return name === "AbortError";
}

export type SharePdfResult = "shared" | "cancelled" | "failed" | "unsupported";

/**
 * iPhone path: hand the real PDF to the iOS share sheet (Print, Save to
 * Files, Mail, Messages).
 *
 * IMPORTANT: navigator.share() is invoked synchronously (no await before it)
 * so WebKit still sees the tap's user activation. Callers must pass a PDF
 * that is already built.
 */
export function sharePdfFile(file: File, title: string): Promise<SharePdfResult> {
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };
  if (typeof nav.share !== "function") return Promise.resolve("unsupported");
  const payload: ShareData = { files: [file], title };
  if (typeof nav.canShare === "function") {
    try {
      if (!nav.canShare(payload)) return Promise.resolve("unsupported");
    } catch {
      return Promise.resolve("unsupported");
    }
  }
  let pending: Promise<void>;
  try {
    pending = nav.share(payload);
  } catch (e) {
    return Promise.resolve(isShareAbort(e) ? "cancelled" : "failed");
  }
  return Promise.resolve(pending).then(
    () => "shared" as const,
    (e: unknown) => (isShareAbort(e) ? ("cancelled" as const) : ("failed" as const)),
  );
}

function openHtmlPreview(html: string, pdf?: PreviewPdf): boolean {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("title", "RvFOX Pro Vehicle History Report");
    iframe.style.cssText =
      "position:fixed;inset:0;z-index:99999;width:100%;height:100%;border:0;background:#e6eef7;";
    iframe.src = url;

    const closeBar = document.createElement("div");
    closeBar.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;z-index:100000;display:flex;flex-wrap:wrap;gap:8px;padding:12px 14px;padding-bottom:max(12px,env(safe-area-inset-bottom));background:#0b1b33;";

    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText =
      "flex-basis:100%;margin:0;text-align:center;font:600 12px system-ui,sans-serif;color:#9fd0ff;";

    const mk = (label: string, primary?: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.style.cssText = primary
        ? "flex:1;padding:14px;border:0;border-radius:999px;font-weight:800;background:#3b9eff;color:#041018;font-size:14px;"
        : "padding:14px 16px;border:0;border-radius:999px;font-weight:800;background:rgba(255,255,255,.14);color:#fff;font-size:14px;";
      return b;
    };
    const printBtn = mk("Save as PDF / Print", true);
    const doneBtn = mk("Done");

    let pdfObjectUrl: string | null = null;
    let showingPdf = false;
    let pdfFrame: HTMLIFrameElement = iframe;
    let pdfPanel: HTMLDivElement | null = null;
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string } | null;
      if (!data || typeof data !== "object") return;
      // Once the PDF itself is shown, the inner HTML buttons are gone.
      if (showingPdf) return;
      if (ev.source && iframe.contentWindow && ev.source !== iframe.contentWindow) return;
      if (data.type === "rvfax-export-close") cleanup();
      if (data.type === "rvfax-export-print") runConfirm();
    };
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      iframe.remove();
      pdfFrame.remove();
      pdfPanel?.remove();
      closeBar.remove();
      URL.revokeObjectURL(url);
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
    };

    const appleTouch =
      isNative() ||
      isIOS() ||
      (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent));

    // iPhone / Android / Capacitor: iframe.contentWindow.print() and
    // window.print() inside the preview are ignored silently. The real PDF is
    // built ahead of time and shared from the tap instead.
    let pdfSettled = false;
    let pdfReady: File | null = null;
    if (pdf) {
      void pdf.file.then(
        (f) => {
          pdfReady = f;
          pdfSettled = true;
        },
        () => {
          pdfReady = null;
          pdfSettled = true;
        },
      );
    }

    /**
     * Guaranteed visible output: render the real PDF inside the preview
     * itself. Needs no popup, download, or share sheet, so it works in iOS
     * Safari and the Capacitor WKWebView where <a download> and window.open
     * are silently ignored.
     */
    const showPdfInPreview = (file: File, message: string, shareLabel: boolean) => {
      if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
      pdfObjectUrl = URL.createObjectURL(file);
      showingPdf = true;
      // WebKit will not navigate an already-loaded blob: HTML iframe to a PDF,
      // so mount a fresh frame for the PDF instead of reusing the preview.
      const fresh = document.createElement("iframe");
      fresh.setAttribute("title", file.name);
      fresh.style.cssText = iframe.style.cssText;
      fresh.style.background = "#ffffff";
      fresh.src = pdfObjectUrl;
      pdfFrame.remove();
      pdfFrame = fresh;
      document.body.appendChild(fresh);
      iframe.style.visibility = "hidden";

      // Always-visible result card with a real link. A user tap on a link is
      // allowed to open the PDF even where script-driven downloads, popups,
      // and the share sheet are ignored (iOS Safari / Capacitor WKWebView).
      pdfPanel?.remove();
      const panel = document.createElement("div");
      panel.setAttribute("data-rvfox-pdf-ready", "1");
      panel.style.cssText =
        "position:fixed;left:12px;right:12px;bottom:calc(max(12px,env(safe-area-inset-bottom)) + 96px);z-index:100001;display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:16px;background:#ffffff;border:2px solid #1648C8;box-shadow:0 8px 24px rgba(0,0,0,.25);color:#000000;font:700 14px system-ui,sans-serif;";
      const name = document.createElement("p");
      name.style.cssText = "margin:0;color:#000000;overflow-wrap:anywhere;";
      name.textContent = "PDF ready: " + file.name;
      const open = document.createElement("a");
      open.href = pdfObjectUrl;
      open.target = "_blank";
      open.rel = "noopener";
      open.textContent = "Open PDF (print or save)";
      open.setAttribute("data-rvfox-open-pdf", "1");
      open.style.cssText =
        "display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:999px;background:#1648C8;color:#ffffff;text-decoration:none;font-weight:800;";
      const hint = document.createElement("p");
      hint.style.cssText = "margin:0;color:#000000;font-weight:600;font-size:12px;";
      hint.textContent = "Opens the PDF so you can print it or save it to Files.";
      panel.append(name, open, hint);
      pdfPanel = panel;
      document.body.appendChild(panel);

      status.textContent = message;
      if (shareLabel) printBtn.textContent = "Share / Save PDF";
    };

    let busy = false;
    const handlePrint = async () => {
      if (!pdf) {
        // No PDF source: fall back to printing the preview itself.
        try {
          const w = iframe.contentWindow;
          w?.scrollTo(0, 0);
          window.setTimeout(() => {
            w?.focus();
            w?.print();
          }, 120);
        } catch {
          /* */
        }
        return;
      }
      if (!pdfSettled) {
        status.textContent = "Preparing PDF…";
        try {
          pdfReady = await pdf.file;
        } catch {
          pdfReady = null;
        }
        pdfSettled = true;
        busy = false;
        if (!pdfReady) {
          status.textContent = "Could not build the PDF. Try again.";
          return;
        }
        // The tap's activation is gone after waiting, so do not call the
        // share sheet here. Show the PDF and let the next tap share it.
        showPdfInPreview(
          pdfReady,
          appleTouch
            ? "PDF ready - tap Share / Save PDF or Open PDF."
            : "PDF ready - print or save it from this viewer.",
          appleTouch,
        );
        return;
      }
      const file = pdfReady;
      if (!file) {
        busy = false;
        status.textContent = "Could not build the PDF. Try again.";
        return;
      }

      if (!appleTouch) {
        // Desktop: open the clean one-page RvFOX PDF in a new tab; its viewer
        // prints or saves it. If the popup is blocked, show it in the preview.
        try {
          const pdfUrl = URL.createObjectURL(file);
          let tab: Window | null = null;
          try {
            tab = window.open(pdfUrl, "_blank");
          } catch {
            tab = null;
          }
          if (tab) {
            window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 120_000);
            status.textContent = "PDF opened - print or save it from the PDF viewer.";
          } else {
            URL.revokeObjectURL(pdfUrl);
            showPdfInPreview(file, "PDF ready - print or save it from this viewer.", false);
          }
        } finally {
          busy = false;
        }
        return;
      }

      // Mobile: call the share sheet synchronously from this tap.
      const result = await sharePdfFile(file, pdf.title);
      busy = false;
      if (result === "shared") {
        status.textContent = "Pick Print or Save to Files in the share sheet.";
        return;
      }
      if (result === "cancelled") {
        status.textContent = "Share sheet closed. Tap again to save or print.";
        return;
      }
      // Share sheet unavailable or failed: show the PDF so it is never a silent no-op.
      showPdfInPreview(
        file,
        result === "unsupported"
          ? "Share sheet isn't available here - tap Open PDF to view, print, or save it."
          : "Couldn't open the share sheet - tap Open PDF to view, print, or save it.",
        true,
      );
    };

    const runConfirm = () => {
      if (busy) return;
      busy = true;
      void handlePrint().catch(() => {
        busy = false;
        if (pdfReady) {
          showPdfInPreview(
            pdfReady,
            "Something went wrong opening the share sheet - tap Open PDF to view, print, or save it.",
            appleTouch,
          );
        } else {
          status.textContent = "Could not build the PDF. Try again.";
        }
      });
    };

    printBtn.onclick = () => {
      runConfirm();
    };
    doneBtn.onclick = cleanup;
    window.addEventListener("message", onMessage);
    closeBar.append(status, printBtn, doneBtn);
    document.body.append(iframe, closeBar);
    return true;
  } catch {
    const w = window.open(url, "_blank");
    if (w) {
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    }
    URL.revokeObjectURL(url);
    return false;
  }
}

/**
 * Export report — hybrid RvFOX Pro + CARFAX-structure dossier.
 */
export async function exportVehicleReport(opts: {
  reportElementId?: string;
  title: string;
  subtitle: string;
  filenameBase?: string;
  meta?: ReportExportMeta;
}): Promise<ExportResult> {
  const id = opts.reportElementId ?? "rvfax-vehicle-report";
  const root = document.getElementById(id);
  if (!root) {
    return { ok: false, error: "Report not found on screen." };
  }

  const clone = sanitizeClone(root);
  clone.querySelectorAll("[data-no-export]").forEach((n) => n.remove());

  const filename = `${(opts.filenameBase || "RvFOX-Pro-Report").replace(/[^\w.-]+/g, "_")}.html`;
  const html = buildStandaloneHtml({
    title: opts.title,
    subtitle: opts.subtitle,
    bodyHtml: clone.innerHTML,
    meta: opts.meta,
  });

  const native = isNative();
  const ios = isIOS();

  const pdfFilename = filename.replace(/\.html$/, "") + ".pdf";
  const variant: "compare" | "coach" =
    id === "rvfax-compare-report" || Boolean(clone.querySelector("[data-compare-section]"))
      ? "compare"
      : "coach";
  const blocks = extractReportBlocks(clone);
  const pdfSource: PreviewPdf = {
    filename: pdfFilename,
    title: opts.title,
    file:
      typeof File === "function"
        ? buildReportPdf({
            title: opts.title,
            subtitle: opts.subtitle,
            variant,
            blocks,
          })
            .then(
              (bytes) =>
                new File([new Uint8Array(bytes)], pdfFilename, { type: "application/pdf" }),
            )
            .catch(() => null)
        : Promise.resolve(null),
  };

  if (native || ios) {
    const previewed = openHtmlPreview(html, pdfSource);
    if (previewed) return { ok: true, method: "preview" };
    const shared = await shareFile(filename, html, opts.title);
    if (shared) return { ok: true, method: "share" };
    try {
      downloadBlob(filename, html);
      return { ok: true, method: "download" };
    } catch {
      return { ok: false, error: "Could not open the report." };
    }
  }

  try {
    const previewed = openHtmlPreview(html, pdfSource);
    if (previewed) return { ok: true, method: "preview" };

    document.body.classList.add("printing-rv-report");
    const scroller = document.getElementById("rvfax-report-scroll");
    const prev: Array<{ el: HTMLElement; css: string }> = [];
    const expand = (el: HTMLElement | null) => {
      if (!el) return;
      prev.push({ el, css: el.style.cssText });
      el.style.height = "auto";
      el.style.maxHeight = "none";
      el.style.overflow = "visible";
    };
    expand(scroller);
    expand(root);

    const after = () => {
      document.body.classList.remove("printing-rv-report");
      prev.forEach(({ el, css }) => {
        el.style.cssText = css;
      });
      window.removeEventListener("afterprint", after);
    };
    window.addEventListener("afterprint", after);
    window.scrollTo(0, 0);
    window.print();
    window.setTimeout(after, 3000);
    return { ok: true, method: "print" };
  } catch {
    downloadBlob(filename, html);
    return { ok: true, method: "download" };
  }
}
