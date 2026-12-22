import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Download,
  GitCompare,
  Loader2,
  Printer,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { RVResult } from "@/lib/rv/catalog";
import {
  buildCompareReport,
  capCompareItems,
  compareRowSection,
  compareSelectionKey,
  type CompsMap,
  type CompareCell,
  type CompareReport,
  type CompareRow,
  type LiveMap,
} from "@/lib/rv/compare";
import { CATALOG_ESTIMATE_LABEL } from "@/lib/rv/publicListingComps";
import { buildBrochureSpecs } from "@/lib/rv/brochureSpecs";
import { hydrateShareCoachResult } from "@/lib/rv/shareKit";
import { fetchLiveDossier, peekVerifiedDossier } from "@/lib/rv/liveDossier";
import { researchAccessHeaders } from "@/lib/access/researchUnlock";
import { fetchPublicListingComps } from "@/lib/rv/publicListingComps";


import { exportVehicleReport } from "@/lib/rv/exportReport";
import { cn } from "@/lib/utils";

import { SuiteDisclaimer } from "@/components/shell/SuiteDisclaimer";
import { SuiteRaidhoBackdrop } from "@/components/shell/SuitePage";

/** Client cap for the AI difference summary; after this the spinner clears and an error shows. */
export const COMPARE_SUMMARY_TIMEOUT_MS = 45_000;
/** Max wait for live specs before the AI summary starts with catalog specs. */
export const COMPARE_LIVE_WAIT_MS = 20_000;

function toneClass(tone: CompareCell["tone"], emphasis?: boolean) {
  switch (tone) {
    case "better":
      return emphasis
        ? "bg-emerald-500/35 text-white border-emerald-400/70 ring-1 ring-emerald-400/40 print:bg-emerald-100 print:text-emerald-900 print:border-emerald-400"
        : "bg-emerald-500/20 text-white border-emerald-400/45 print:bg-emerald-50 print:text-emerald-900 print:border-emerald-300";
    case "worse":
      return emphasis
        ? "bg-ruby/35 text-white border-ruby/70 ring-1 ring-ruby/50 print:bg-red-100 print:text-red-900 print:border-red-400"
        : "bg-ruby/20 text-white border-ruby/45 print:bg-red-50 print:text-red-800 print:border-red-300";
    case "equal":
      return "bg-black/40 text-white border-white/12 print:bg-slate-50 print:text-slate-800 print:border-slate-200";
    default:
      return "bg-black/30 text-white border-white/10 print:bg-white print:text-slate-600";
  }
}

export function RvCompare({
  items,
  onBack,
  onOpen,
}: {
  items: RVResult[];
  onBack: () => void;
  onOpen?: (r: RVResult) => void;
}) {
  const [liveMap, setLiveMap] = useState<LiveMap>({});
  const [liveLoading, setLiveLoading] = useState(true);
  const [liveWaitExpired, setLiveWaitExpired] = useState(false);
  const [compsMap, setCompsMap] = useState<CompsMap>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryLive, setSummaryLive] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryRetry, setSummaryRetry] = useState(0);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  // Parallel live Grok for every coach in the set
  useEffect(() => {
    const ctrl = new AbortController();
    setLiveLoading(true);

    // Seed from verified cache so columns aren't wrong while live runs
    const seed: LiveMap = {};
    for (const r of capCompareItems(items)) {
      const peek = peekVerifiedDossier(r.year, r.make, r.model, r.floorplan);
      if (peek) seed[compareSelectionKey(r)] = peek;
    }
    if (Object.keys(seed).length) setLiveMap(seed);

    Promise.all(
      capCompareItems(items).map(async (raw) => {
        const r = hydrateShareCoachResult(raw);
        const br = buildBrochureSpecs(
          r.data,
          r.year,
          r.make,
          r.model,
          r.floorplan,
        );
        const res = await fetchLiveDossier(
          r.year,
          r.make,
          r.model,
          r.floorplan,
          ctrl.signal,
          {
            engine: br.engine,
            horsepower: br.horsepower,
            torque: br.torque,
            chassis: br.chassis,
            transmission: br.transmission,
            fuelType: r.data.fuelType,
            type: r.data.type,
            dataSource: br.dataSource,
            accuracyNote: br.accuracyNote,
          },
        );
        if (ctrl.signal.aborted)
          return { key: compareSelectionKey(r), data: null };
        return {
          key: compareSelectionKey(r),
          data: res.ok ? res.data : null,
        };
      }),
    ).then((rows) => {
      if (ctrl.signal.aborted) return;
      const map: LiveMap = { ...seed };
      for (const row of rows) {
        if (row.data) map[row.key] = row.data;
      }
      setLiveMap(map);
      setLiveLoading(false);
    }).catch(() => {
      // A thrown live lookup must not leave the AI summary waiting forever.
      if (!ctrl.signal.aborted) setLiveLoading(false);
    });

    return () => ctrl.abort();
  }, [items]);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all(
      capCompareItems(items).map(async (r) => {
        const data = await fetchPublicListingComps(
          {
            year: r.year,
            make: r.make,
            model: r.model,
            floorplan: r.floorplan,
          },
          ctrl.signal,
        );
        return { key: compareSelectionKey(r), data };
      }),
    ).then((rows) => {
      if (ctrl.signal.aborted) return;
      const map: CompsMap = {};
      for (const row of rows) {
        if (row.data) map[row.key] = row.data;
      }
      setCompsMap(map);
    });
    return () => ctrl.abort();
  }, [items]);

  const report: CompareReport = useMemo(
    () => buildCompareReport(items, liveMap, compsMap),
    [items, liveMap, compsMap],
  );

  const titleLine = useMemo(
    () =>
      report.columns
        .map(
          (c) =>
            `${c.year} ${c.make} ${c.model}${c.floorplan ? ` ${c.floorplan}` : ""}`,
        )
        .join(" vs "),
    [report.columns],
  );

  const exportPdf = async () => {
    if (exportBusy) return;
    setExportBusy(true);
    setExportMsg("Preparing PDF…");
    try {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const res = await exportVehicleReport({
        reportElementId: "rvfax-compare-report",
        title: `RvFOX Pro Compare · ${titleLine}`,
        subtitle: `Comparison Report · ${report.generatedAt} · ${report.columns.length} coaches${report.liveCount ? ` · ${report.liveCount} live` : ""}`,
        filenameBase: `RvFOX-Pro-Compare-${report.columns.map((c) => c.model).join("-")}`,

      });
      if (!res.ok) setExportMsg(res.error);
      else if (res.method === "share")
        setExportMsg("Shared — pick Print or Save to Files for PDF");
      else if (res.method === "print")
        setExportMsg("Print dialog opened — choose Save as PDF");
      else if (res.method === "preview")
        setExportMsg("Preview open — tap Save as PDF / Print");
      else setExportMsg("Report downloaded — open it and Print → PDF");
    } catch (e) {
      setExportMsg(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExportBusy(false);
      window.setTimeout(() => setExportMsg(null), 5000);
    }
  };

  useEffect(() => {
    setLiveWaitExpired(false);
    const t = window.setTimeout(() => setLiveWaitExpired(true), COMPARE_LIVE_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [items]);

  // AI summary after live specs settle (or fail, or take too long)
  useEffect(() => {
    if (liveLoading && !liveWaitExpired) return;
    const ctrl = new AbortController();
    setLoadingSummary(true);
    setSummaryError(null);
    const coaches = report.columns.map((c, idx) => {
      const cell = (id: string) =>
        report.rows.find((r) => r.id === id)?.cells[idx]?.value;
      return {
        year: c.year,
        make: c.make,
        model: c.model,
        floorplan: c.floorplan || undefined,
        type: c.type,
        rating: c.rating,
        engine: cell("engine"),
        chassis: cell("chassis"),
        length: cell("length"),
        sleeps: cell("sleeps"),
        slides: cell("slides"),
        layout: cell("layout"),
        retailHigh: report.rows.find((r) => r.id === "retailHi")?.cells[idx]
          ?.raw,
        tradeIn: report.rows.find((r) => r.id === "trade")?.cells[idx]?.raw,
        live: c.live,
      };
    });

    // Strict client timeout: the summary must either finish or show an error,
    // never spin forever if the server or network stalls.
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, COMPARE_SUMMARY_TIMEOUT_MS);

    fetch("/api/rvfax/compare", {
      method: "POST",
      headers: researchAccessHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ coaches }),
      signal: ctrl.signal,
    })
      .then(async (resp) => {
        if (ctrl.signal.aborted) return;
        let json: { summary?: string; live?: boolean; error?: string } = {};
        try {
          json = (await resp.json()) as typeof json;
        } catch {
          json = {};
        }
        if (ctrl.signal.aborted) return;
        if (!resp.ok) {
          setSummaryError(
            json.error ||
              (resp.status === 401 || resp.status === 403
                ? "AI summary is locked for this phone. The comparison table above is complete."
                : "AI summary failed (" + resp.status + "). The comparison table above is complete."),
          );
          setSummary(null);
          setLoadingSummary(false);
          return;
        }
        if (!json.summary) {
          setSummaryError("AI summary came back empty. The comparison table above is complete.");
          setSummary(null);
          setSummaryLive(false);
          setLoadingSummary(false);
          return;
        }
        setSummary(json.summary);
        setSummaryLive(Boolean(json.live));
        setSummaryError(null);
        setLoadingSummary(false);
      })
      .catch((e) => {
        if (timedOut) {
          setSummary(null);
          setSummaryError(
            "AI summary timed out. The comparison table above is complete. Reopen Compare to try again.",
          );
          setLoadingSummary(false);
          return;
        }
        // Aborted by cleanup (unmount or inputs changed); the next run owns the spinner.
        if (ctrl.signal.aborted) return;
        if (e instanceof Error && e.name === "AbortError") return;
        setSummary(null);
        setSummaryError(
          "Couldn't reach the AI summary. The comparison table above is complete.",
        );
        setLoadingSummary(false);
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [liveLoading, liveWaitExpired, report, summaryRetry]);

  const n = report.columns.length;
  /** Sticky label col + equal coach cols — labels never scroll off */
  const gridCols =
    n === 2
      ? "grid-cols-[7.25rem_minmax(0,1fr)_minmax(0,1fr)]"
      : "grid-cols-[7.25rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]";

  const hi = report.highestRatingIndex;
  const lo = report.lowestRatingIndex;

  return (
    <div
      className="rvfax-screen relative flex h-full flex-col overflow-hidden text-white"
      data-readable-cards=""
      data-compare-view=""
      data-raidho-only=""
    >
      <SuiteRaidhoBackdrop bleed />

      <div
        data-app-scroll
        className="rv-scroll relative z-10 h-full overflow-y-auto overscroll-y-contain"
      >
        <div
          className="rvfax-report-chrome sticky top-0 z-30 border-b border-white/15"
          data-no-export
        >
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 px-3 pb-2.5 sm:px-4">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/20 bg-black/40 px-3.5 py-2 text-[12px] font-bold text-white"
            >
              <ArrowLeft className="size-3.5" />
              Back
            </button>
            <p className="text-[11px] font-bold tracking-[0.14em] text-white/70">
              COMPARE · {n} COACHES
            </p>
            <button
              type="button"
              onClick={() => void exportPdf()}
              disabled={exportBusy}
              className={cn(
                "inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-full border border-white/25 bg-black/50 px-3 py-2 text-[12px] font-bold text-white active:scale-[0.97]",
                exportBusy && "opacity-70",
              )}
            >
              {exportBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Printer className="size-3.5" />
              )}
              PDF
            </button>
          </div>
        </div>
        <div
          id="rvfax-compare-report"
          data-lot-desk-compare=""
          className="mx-auto w-full max-w-2xl space-y-3 px-3 pb-20 pt-3 sm:px-4"
        >
          {exportMsg ? (
            <div
              role="status"
              data-no-export
              className="print:hidden rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-[12px] font-semibold text-white"
            >
              {exportMsg}
            </div>
          ) : null}

          <header className="glass-prestige overflow-hidden rounded-[1.25rem]">
            <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5">
              <span className="rounded bg-white px-1.5 py-0.5 text-[9px] font-black text-slate-900">
                RV Fox
              </span>
              <p className="text-[13px] font-bold text-white">
                Comparison Report
              </p>
              <GitCompare className="ml-auto size-4 text-sky-300" />
            </div>
            <div className="p-3.5">
              <p className="text-[11px] text-white">{report.generatedAt}</p>
              <p className="mt-1 text-[13px] font-semibold text-white">
                {titleLine}
              </p>
              <p className="mt-2 text-[11px] leading-snug text-white">
                Market prefers sold comps when they exist, then live research,
                then a {CATALOG_ESTIMATE_LABEL.toLowerCase()}. Low comps hide
                Retail High. Not a paid book.
              </p>
              {liveLoading ? (
                <p className="mt-2 flex items-center gap-2 text-[12px] text-white">
                  <Loader2 className="size-3.5 animate-spin" />
                  Refreshing figures…
                </p>
              ) : null}
            </div>
          </header>

          {/* Rating callout strip */}
          <div className={cn("grid gap-1.5", gridCols)}>
            <div className="flex items-center pr-1 text-[10px] font-bold tracking-wide text-white">
              Rating
            </div>
            {report.columns.map((c, i) => {
              const isHi = i === hi && hi !== lo;
              const isLo = i === lo && hi !== lo;
              return (
                <div
                  key={`rate-${c.key}`}
                  className={cn(
                    "rounded-xl border px-2 py-2 text-center",
                    isHi &&
                      "border-emerald-400/60 bg-emerald-500/25 text-white",
                    isLo && "border-ruby/60 bg-ruby/25 text-white",
                    !isHi &&
                      !isLo &&
                      "border-white/12 bg-black/55 text-white",
                  )}
                >
                  {isHi ? (
                    <p className="mb-0.5 flex items-center justify-center gap-1 text-[9px] font-bold uppercase tracking-wide text-emerald-200">
                      <Trophy className="size-3" /> Highest
                    </p>
                  ) : null}
                  {isLo ? (
                    <p className="mb-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                      Lowest
                    </p>
                  ) : null}
                  <p className="text-[22px] font-black leading-none">
                    {c.rating.toFixed(1)}
                  </p>
                  <p className="mt-0.5 text-[10px] opacity-80">/ 5.0</p>
                </div>
              );
            })}
          </div>

          <div className={cn("grid gap-1.5", gridCols)}>
            <div className="flex items-end pb-1 pr-1 text-[10px] font-bold tracking-wide text-white">
              Coach
            </div>
            {report.columns.map((c, i) => (
              <button
                key={c.key}
                type="button"
                onClick={() => onOpen?.(c.result)}
                className={cn(
                  "min-w-0 rounded-xl border p-2 text-left transition active:scale-[0.99]",
                  i === hi && hi !== lo
                    ? "border-emerald-400/50 bg-emerald-500/15"
                    : i === lo && hi !== lo
                      ? "border-ruby/40 bg-ruby/10"
                      : "border-white/15 bg-white/5",
                )}
              >
                <p className="text-[9px] font-bold tracking-wide text-sky-300">
                  COACH {i + 1}
                  {c.live ? " · LIVE" : ""}
                </p>
                <p className="mt-0.5 text-[12px] font-bold leading-snug text-white">
                  {c.year} {c.make}
                </p>
                <p className="text-[12px] font-semibold text-white">
                  {c.model}
                  {c.floorplan ? ` · ${c.floorplan}` : ""}
                </p>
                <p className="mt-1 text-[10px] text-white">{c.type}</p>
              </button>
            ))}
          </div>

          {(["market", "facts", "more"] as const).map((section) => {
            const rows = report.rows.filter((r) => {
              if (compareRowSection(r.id) !== section) return false;
              if (r.id === "retailHi" && report.columns.every((c) => c.hideRetailHigh)) {
                return false;
              }
              return true;
            });
            if (!rows.length) return null;
            const title =
              section === "market"
                ? "Market"
                : section === "facts"
                  ? "Key Facts"
                  : "More specs";
            return (
              <CompareRowSectionTable
                key={section}
                section={section}
                title={title}
                rows={rows}
                gridCols={gridCols}
              />
            );
          })}

          <section className="glass-prestige overflow-hidden rounded-[1.15rem]">
            <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2">
              <Sparkles className="size-3.5 text-white" />
              <p className="text-[11px] font-bold tracking-wide text-white">
                AI difference summary
              </p>
              {summaryLive ? (
                <span className="ml-auto rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                  Compared
                </span>
              ) : null}
            </div>
            <div className="p-3.5">
              {(liveLoading && !liveWaitExpired) || loadingSummary ? (
                <p data-compare-summary-loading className="flex items-center gap-2 text-[13px] text-white">
                  <Loader2 className="size-4 animate-spin text-sky-300" />
                  Grok is comparing these coaches…
                </p>
              ) : summaryError ? (
                <div className="space-y-2.5">
                  <p data-compare-summary-error role="status" className="text-[13px] font-semibold text-white">{summaryError}</p>
                  <button
                    type="button"
                    data-compare-summary-retry
                    onClick={() => {
                      setSummaryError(null);
                      setLoadingSummary(true);
                      setSummaryRetry((n) => n + 1);
                    }}
                    className="inline-flex min-h-[40px] touch-manipulation items-center rounded-full border border-white/40 bg-white px-4 py-2 text-[12px] font-bold text-black active:scale-[0.98]"
                  >
                    Retry AI summary
                  </button>
                </div>
              ) : summary ? (
                <div data-compare-summary className="whitespace-pre-wrap text-[13px] leading-relaxed text-white">
                  {summary}
                </div>
              ) : (
                <p className="text-[13px] text-white">No summary yet.</p>
              )}
            </div>
          </section>

          <div className="print:hidden flex flex-col gap-2 pt-1" data-no-export>
            <button
              type="button"
              onClick={() => void exportPdf()}
              disabled={exportBusy}
              className="flex w-full touch-manipulation items-center justify-center gap-2 rounded-full border border-white/25 bg-white/10 py-3.5 text-sm font-bold text-white active:scale-[0.98] disabled:opacity-70"
            >
              {exportBusy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Download className="size-4" />
              )}
              {exportBusy ? "Preparing PDF…" : "Save / Print PDF"}
            </button>
          </div>

          <SuiteDisclaimer className="pb-4" />
        </div>
      </div>
    </div>
  );
}

function CompareRowSectionTable({
  section,
  title,
  rows,
  gridCols,
}: {
  section: "market" | "facts" | "more";
  title: string;
  rows: CompareRow[];
  gridCols: string;
}) {
  return (
    <section
      data-compare-section={section}
      className="glass-prestige overflow-hidden rounded-[1.15rem]"
    >
      <div className="border-b border-white/10 px-3 py-2">
        <p className="text-[11px] font-bold tracking-wide text-white">{title}</p>
      </div>
      <div className="divide-y divide-white/10">
        {rows.map((r) => {
          const isRating = r.id === "rating";
          const isMarketValue = r.id === "marketValue";
          return (
            <div
              key={r.id}
              className={cn(
                "grid gap-1.5 px-2 py-2.5 sm:px-3",
                gridCols,
                (isRating || isMarketValue) && "bg-white/[0.03]",
              )}
            >
              <div className="flex items-center pr-1">
                <p className="w-full whitespace-normal break-words text-[10px] font-bold leading-snug tracking-wide text-white print:text-slate-700">
                  {r.label}
                </p>
              </div>
              {r.cells.map((cell, i) => (
                <div
                  key={`${r.id}-${i}`}
                  className={cn(
                    "min-w-0 rounded-lg border px-1.5 py-1.5 text-[10px] font-semibold leading-snug sm:px-2 sm:text-[11px]",
                    toneClass(cell.tone, isRating || isMarketValue),
                    (isRating || isMarketValue) &&
                      "text-[13px] font-black tabular-nums sm:text-[14px]",
                  )}
                >
                  {cell.tone === "better" ? (
                    <span className="mb-0.5 flex items-center gap-0.5 text-[8px] font-bold uppercase tracking-wide opacity-90 sm:text-[9px]">
                      <Trophy className="size-2.5 shrink-0" />{" "}
                      {isRating ? "Highest" : "Best"}
                    </span>
                  ) : null}
                  {cell.tone === "worse" && isRating ? (
                    <span className="mb-0.5 block text-[8px] font-bold uppercase tracking-wide opacity-90 sm:text-[9px]">
                      Lowest
                    </span>
                  ) : cell.tone === "worse" && !isRating ? (
                    <span className="mb-0.5 block text-[8px] font-bold uppercase tracking-wide opacity-80 sm:text-[9px]">
                      Lower
                    </span>
                  ) : null}
                  <span className="break-words">{cell.value || "—"}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
