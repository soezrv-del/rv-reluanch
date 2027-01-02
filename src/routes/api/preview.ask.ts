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
import {
  buildPreviewSummary,
  extractSourceUrls,
  identityFromAsk,
  type PreviewRatings,
  type PreviewRecall,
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

async function lookupRecalls(
  year: string,
  make: string,
  model: string,
): Promise<{ recalls: PreviewRecall[]; note: string }> {
  if (!year || !make || !model) {
    return { recalls: [], note: "Need year, make, and model to look up NHTSA recalls." };
  }
  // Call NHTSA directly so a protected preview host cannot hide recall rows.
  const makes = [make, make.replace(/\b(Coach|Motorhomes?)\b/gi, "").trim()].filter(
    (value, index, all) => value && all.indexOf(value) === index,
  );
  const models = [
    model,
    model.replace(/\bseries\s+[a-z0-9]+\b/gi, "").replace(/\s+/g, " ").trim(),
    model.trim().split(/\s+/)[0] || "",
  ].filter((value, index, all) => value && all.indexOf(value) === index);
  try {
    for (const makeName of makes) {
      for (const modelName of models) {
        const url = new URL("https://api.nhtsa.gov/recalls/recallsByVehicle");
        url.searchParams.set("make", makeName);
        url.searchParams.set("model", modelName);
        url.searchParams.set("modelYear", year);
        const res = await fetch(url, {
          headers: { Accept: "application/json", "User-Agent": "RVFAX/1.0 (nhtsa-lookup)" },
        });
        if (!res.ok) continue;
        const body = (await res.json()) as {
          results?: Array<{
            NHTSACampaignNumber?: string;
            Component?: string;
            Summary?: string;
          }>;
        };
        const recalls = (body.results ?? []).map((row) => ({
          campaignNumber: row.NHTSACampaignNumber || "",
          component: row.Component || "",
          summary: row.Summary || "",
        }));
        if (recalls.length) return { recalls, note: "" };
      }
    }
    return { recalls: [], note: "NHTSA returned no recalls for this coach." };
  } catch {
    return { recalls: [], note: "NHTSA recall lookup failed." };
  }
}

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
        const recallLookup = await lookupRecalls(year, make, model);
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
