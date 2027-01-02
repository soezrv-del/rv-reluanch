import { createFileRoute } from "@tanstack/react-router";
import { denyUnlessWhitelisted } from "@/lib/access/httpGate";
import { loadOwnLotSnapshot } from "@/lib/rvgrok/ownLotInventory";
import { executeWebResearch } from "@/lib/rvgrok/webResearchTelemetry";
import { researchTimeoutMs } from "@/lib/rvgrok/webSearch";
import {
  formatOwnerReviewScore,
  resolveOwnerReviewRatings,
} from "@/lib/rv/ownerReviewRatings";
import { answerPreviewLotAsk } from "@/lib/preview/lotAsk";
import { catalogSpecsForLotOrIdentity } from "@/lib/preview/catalogSpecs";
import { lookupPreviewRecalls } from "@/lib/preview/nhtsaLookup";
import {
  buildPreviewSummary,
  extractSourceUrls,
  identityFromAsk,
  type PreviewRatings,
  type PreviewResearch,
} from "@/lib/preview/askSummary";

/**
 * POST /api/preview/ask
 *
 * Grok-style preview: one ask returns lot facts from the saved snapshot
 * plus specs, recalls, ratings, and reviews. Web research never supplies
 * stock, price, or on-lot status.
 */

type Body = { query?: string };

function ratingsFor(make: string, model: string): PreviewRatings | null {
  const ratings = resolveOwnerReviewRatings(make, model);
  if (ratings.quality.score == null && ratings.customerSatisfaction.score == null) {
    return null;
  }
  return {
    quality: formatOwnerReviewScore(ratings.quality.score),
    satisfaction: formatOwnerReviewScore(ratings.customerSatisfaction.score),
    caption: ratings.quality.caption || ratings.customerSatisfaction.caption || "",
    sourceName: ratings.sourceName,
    sourceUrl: ratings.quality.sourceUrl || ratings.customerSatisfaction.sourceUrl || "",
    asOf: ratings.snapshotAsOf || "",
  };
}

export const Route = createFileRoute("/api/preview/ask")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await denyUnlessWhitelisted(request);
        if (denied) return denied;

        let body: Body = {};
        try {
          body = (await request.json()) as Body;
        } catch {
          return Response.json({ error: "Invalid JSON body" }, { status: 400 });
        }
        const query = typeof body.query === "string" ? body.query.trim() : "";
        if (!query) {
          return Response.json({ error: "query is required" }, { status: 400 });
        }

        let origin = "";
        try {
          origin = new URL(request.url).origin;
        } catch {
          origin = "";
        }

        const snapshot = await loadOwnLotSnapshot({ requestOrigin: origin });
        const lot = answerPreviewLotAsk(snapshot, query);
        const identity = identityFromAsk(query, lot);
        const specs = await catalogSpecsForLotOrIdentity(identity, lot.units);

        const year = identity?.year || "";
        const make = identity?.make || "";
        const model = identity?.model || "";
        const recallLookup = await lookupPreviewRecalls(year, make, model);
        const ratings = make ? ratingsFor(make, model) : null;

        const lotNames = lot.units.map((unit) => unit.title).filter(Boolean).slice(0, 6);
        const researchQuery = [
          `Research specs, recalls, ratings, and owner reviews for: ${identity?.label || query}.`,
          lotNames.length ? `Saved-lot matches: ${lotNames.join("; ")}.` : "",
          "Do not report dealer stock, sale price, MSRP, or on-lot status.",
          "Cite sources with URLs. If a fact is not found, say it was not found. Never invent data.",
        ]
          .filter(Boolean)
          .join(" ");

        const researched = await executeWebResearch({
          query: researchQuery,
          catalogBlock: specs.map((row) => `${row.label}: ${row.value}`).join("\n"),
          apiKey: process.env.XAI_API_KEY,
          timeoutMs: researchTimeoutMs("chat", researchQuery),
          profile: "chat",
          requestOrigin: origin,
          skipGate: true,
          ownLotSnapshot: snapshot,
        });

        const notes = researched.ok ? researched.notes : "";
        const research: PreviewResearch = {
          ok: researched.ok,
          notes,
          reason: researched.ok ? "" : researched.reason,
          sources: extractSourceUrls(notes),
        };

        const summary = buildPreviewSummary({
          query,
          lot,
          specs,
          recalls: recallLookup.recalls,
          recallNote: recallLookup.note,
          ratings,
          research,
        });

        return Response.json({ ok: true, summary });
      },
    },
  },
});
