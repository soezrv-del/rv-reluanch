/**
 * One-tap customer PDF for a preview summary.
 * Reuses the existing report PDF builder and the iPhone share-sheet path.
 */

import { buildReportPdf, pdfSafe, type PdfBlock } from "../rv/reportPdf.ts";
import { isShareAbortError } from "../rv/shareReportSend.ts";
import { summaryPdfBlocks, type PreviewSummary } from "./askSummary.ts";

function pdfSafeBlock(block: PdfBlock): PdfBlock {
  if (block.kind === "row") {
    return { kind: "row", cells: block.cells.map((cell) => pdfSafe(cell.replace(/[✓✔]/g, "").replace(/→/g, "->"))) };
  }
  return {
    kind: block.kind,
    text: pdfSafe(block.text.replace(/[✓✔]/g, "").replace(/→/g, "->")),
  };
}

export function previewPdfName(summary: PreviewSummary): string {
  const slug = (summary.headline || "rv-summary")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `rvfox-${slug || "summary"}.pdf`;
}

export async function buildPreviewSummaryPdf(summary: PreviewSummary): Promise<Uint8Array> {
  return buildReportPdf({
    title: summary.headline || "RV summary",
    subtitle: "Customer summary · lot numbers from the saved sheet",
    variant: "coach",
    blocks: summaryPdfBlocks(summary).map(pdfSafeBlock),
  });
}

export async function sharePreviewSummaryPdf(
  summary: PreviewSummary,
): Promise<"shared" | "downloaded" | "aborted" | "failed"> {
  const bytes = await buildPreviewSummaryPdf(summary);
  const file = new File([new Uint8Array(bytes)], previewPdfName(summary), {
    type: "application/pdf",
  });
  const payload = {
    files: [file],
    title: summary.headline || "RV summary",
    text: summary.overview,
  };
  const canShare =
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare(payload);
  if (canShare) {
    try {
      await navigator.share(payload);
      return "shared";
    } catch (error) {
      if (isShareAbortError(error)) return "aborted";
    }
  }
  try {
    const href = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = href;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(href);
    return "downloaded";
  } catch {
    return "failed";
  }
}
