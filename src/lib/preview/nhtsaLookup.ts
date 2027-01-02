/**
 * Preview recall lookup. Calls NHTSA directly so a protected preview host
 * cannot hide rows. A failed lookup is not reported as "no recalls".
 */

import type { PreviewRecall } from "./askSummary.ts";

export type RecallLookup = { recalls: PreviewRecall[]; note: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function unique(values: string[]): string[] {
  return values.filter((value, index, all) => value && all.indexOf(value) === index);
}

export async function lookupPreviewRecalls(
  year: string,
  make: string,
  model: string,
  fetchImpl: FetchLike = fetch,
): Promise<RecallLookup> {
  if (!year || !make || !model) {
    return { recalls: [], note: "Need year, make, and model to look up NHTSA recalls." };
  }
  const makes = unique([make, make.replace(/\b(Coach|Motorhomes?)\b/gi, "").trim()]);
  const models = unique([
    model,
    model.replace(/\bseries\s+[a-z0-9]+\b/gi, "").replace(/\s+/g, " ").trim(),
    model.trim().split(/\s+/)[0] || "",
  ]);
  let sawSuccess = false;
  try {
    for (const makeName of makes) {
      for (const modelName of models) {
        const url = new URL("https://api.nhtsa.gov/recalls/recallsByVehicle");
        url.searchParams.set("make", makeName);
        url.searchParams.set("model", modelName);
        url.searchParams.set("modelYear", year);
        const res = await fetchImpl(url.toString(), {
          headers: { Accept: "application/json", "User-Agent": "RVFAX/1.0 (nhtsa-lookup)" },
        });
        if (!res.ok) continue;
        sawSuccess = true;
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
    if (!sawSuccess) {
      return { recalls: [], note: "NHTSA recall lookup failed." };
    }
    return { recalls: [], note: "NHTSA returned no recalls for this coach." };
  } catch {
    return { recalls: [], note: "NHTSA recall lookup failed." };
  }
}
