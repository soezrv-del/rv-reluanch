import { createFileRoute } from "@tanstack/react-router";
import { extractPdfTextFromBuffer } from "@/lib/rv/pdfTextExtract";
import {
  mergeSpecFills,
  runSpecFieldFallback,
  SPEC_ENGINE_OWNED_FIELDS,
  type SpecFieldFill,
  type SpecFieldKey,
} from "@/lib/rv/specFieldFallback";
import {
  loadSpecFallbackKnowledge,
  persistSpecFallbackKnowledge,
} from "@/lib/rvgrok/specFallbackKnowledge";

/**
 * POST /api/rvfax/spec-fallback
 *
 * Field-only scrape for empty catalog cells. Catalog stays SoT.
 * Reads saved Neon coach knowledge first, scrapes remaining empty fields
 * from the internet, and persists sourced fills back to Neon for future lookups.
 */

export const Route = createFileRoute("/api/rvfax/spec-fallback")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: {
          year?: string;
          make?: string;
          model?: string;
          floorplan?: string;
          empty?: SpecFieldKey[];
          rvClass?: string;
          /** Persist sourced fills into shared Neon coach knowledge. */
          pinCoachKnowledge?: boolean;
          knowledgeQuery?: string;
        } = {};
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        const year = String(body.year ?? "").trim();
        const make = String(body.make ?? "").trim();
        const model = String(body.model ?? "").trim();
        const floorplan = String(body.floorplan ?? "").trim();
        if (!year || !make || !model || !floorplan) {
          return Response.json(
            { error: "year, make, model, and floorplan are required" },
            { status: 400 },
          );
        }

        const empty = (Array.isArray(body.empty) ? body.empty : []).filter(
          (k): k is SpecFieldKey =>
            SPEC_ENGINE_OWNED_FIELDS.includes(k as SpecFieldKey),
        );
        if (!empty.length) {
          return Response.json({ ok: true, fills: [] as SpecFieldFill[] });
        }

        const identity = { year, make, model, floorplan };

        // 1. Check shared Neon coach knowledge first so prior searches answer immediately.
        const savedFills = await loadSpecFallbackKnowledge({ identity, empty });
        const savedSet = new Set(savedFills.map((f) => f.field));
        const remaining = empty.filter((f) => !savedSet.has(f));

        // 2. Scrape only the fields still missing after Neon lookup.
        const scrapedFills = remaining.length
          ? await runSpecFieldFallback({
              identity,
              empty: remaining,
              rvClass: body.rvClass,
              extractPdfText: extractPdfTextFromBuffer,
            })
          : [];

        // 3. Persist newly scraped, sourced fills to Neon for future searches.
        if (body.pinCoachKnowledge === true && scrapedFills.length) {
          try {
            await persistSpecFallbackKnowledge({
              identity,
              query:
                typeof body.knowledgeQuery === "string"
                  ? body.knowledgeQuery
                  : "",
              fills: scrapedFills,
            });
          } catch {
            /* fills still return — pin is fail-soft */
          }
        }

        const fills = mergeSpecFills(savedFills, scrapedFills);
        return Response.json({ ok: true, fills });
      },
    },
  },
});
