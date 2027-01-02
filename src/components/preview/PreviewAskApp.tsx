import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { accessHeaders } from "@/lib/access/client";
import { requestResearchUnlock } from "@/lib/access/researchUnlock";
import { readTheme, setTheme } from "@/lib/theme";
import {
  createPushToTalkRecognition,
  getSpeechRecognitionCtor,
  type SpeechRecognitionLike,
} from "@/lib/rvgrok/voice";
import { formatPreviewPrice } from "@/lib/preview/lotAsk";
import type { PreviewSummary } from "@/lib/preview/askSummary";
import { sharePreviewSummaryPdf } from "@/lib/preview/summaryPdf";
import { ShellNavContext, type ShellNavValue } from "@/components/shell/ShellNavContext";
import type { CalSeed } from "@/lib/rv/calHandoff";
import "@/styles/preview.css";

const RvCalApp = lazy(() =>
  import("@/components/rvcal/RvCalApp").then((mod) => ({ default: mod.RvCalApp })),
);

function PreviewCalHost({
  seed,
  onClose,
}: {
  seed: CalSeed;
  onClose: () => void;
}) {
  const [calSeed, setCalSeed] = useState<CalSeed | null>(seed);
  const nav = useMemo<ShellNavValue>(
    () => ({
      tab: "rvcal",
      setTab: () => undefined,
      calSeed,
      calCleanToken: 0,
      openCalWithPrice: (price, label) =>
        setCalSeed({ price, label, token: Date.now() }),
      clearCalSeed: () => setCalSeed(null),
      activeCoach: null,
      setActiveCoach: () => undefined,
      openFactsPicker: () => undefined,
      factsPickerToken: 0,
      factsUnitSeed: null,
      clearFactsUnitSeed: () => undefined,
      openVinDecoder: () => undefined,
      openFactsShare: () => undefined,
      factsShareToken: 0,
      openFactsMarket: () => undefined,
      factsMarketToken: 0,
      tripsHandoff: null,
      openTripsProfile: () => undefined,
      clearTripsHandoff: () => undefined,
      towHandoff: null,
      openTowWithCoach: () => undefined,
      clearTowHandoff: () => undefined,
    }),
    [calSeed],
  );

  return (
    <div className="preview-overlay app-shell" data-preview-cal="">
      <div className="preview-overlay-bar">
        <button type="button" className="preview-btn preview-btn-ghost" onClick={onClose}>
          Close calculator
        </button>
      </div>
      <ShellNavContext.Provider value={nav}>
        <Suspense fallback={<p className="preview-status">Opening calculator…</p>}>
          <RvCalApp />
        </Suspense>
      </ShellNavContext.Provider>
    </div>
  );
}

export function PreviewAskApp() {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<PreviewSummary | null>(null);
  const [pdfNote, setPdfNote] = useState("");
  const [calSeed, setCalSeed] = useState<CalSeed | null>(null);
  const [theme, setThemeState] = useState(() =>
    typeof document === "undefined" ? "light" : readTheme(),
  );
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const finalRef = useRef("");

  const ask = useCallback(async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    setPdfNote("");
    setSummary(null);
    try {
      const res = await fetch("/api/preview/ask", {
        method: "POST",
        headers: accessHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ query: q }),
      });
      if (res.status === 403) {
        requestResearchUnlock("Ask needs an approved number.");
        setError("This preview needs an approved phone number, same as the rest of RvFOX.");
        return;
      }
      const body = (await res.json()) as { summary?: PreviewSummary; error?: string };
      if (!res.ok || !body.summary) {
        setError(body.error || "The summary did not come back.");
        return;
      }
      setSummary(body.summary);
    } catch {
      setError("The summary did not come back.");
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const stopListen = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
    recRef.current = null;
    setListening(false);
  }, []);

  const startListen = useCallback(() => {
    if (!getSpeechRecognitionCtor()) {
      setError("Voice typing is not available in this browser. Type the question instead.");
      return;
    }
    finalRef.current = "";
    const rec = createPushToTalkRecognition({
      onInterim: (text) => setQuery(text),
      onFinal: (text) => {
        finalRef.current = `${finalRef.current} ${text}`.trim();
        setQuery(finalRef.current);
      },
      onError: () => {
        setError("Voice typing stopped. Type the question or try the mic again.");
        setListening(false);
      },
      onEnd: () => {
        setListening(false);
        const spoken = finalRef.current.trim();
        if (spoken) void ask(spoken);
      },
    });
    recRef.current = rec;
    setListening(true);
    setError("");
    rec.start();
  }, [ask]);

  const sendPdf = useCallback(async () => {
    if (!summary) return;
    setPdfNote("Preparing PDF…");
    const result = await sharePreviewSummaryPdf(summary);
    if (result === "shared") setPdfNote("PDF ready to send.");
    else if (result === "downloaded") setPdfNote("PDF downloaded.");
    else if (result === "aborted") setPdfNote("");
    else setPdfNote("The PDF could not be shared.");
  }, [summary]);

  return (
    <div className="preview-shell" data-preview-ask="">
      <div className="preview-top">
        <p className="preview-kicker">RvFOX preview</p>
        <button
          type="button"
          className="preview-btn preview-btn-ghost"
          onClick={() => {
            const next = theme === "dark" ? "light" : "dark";
            setTheme(next);
            setThemeState(next);
          }}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
      </div>

      <h1 className="preview-title">Ask about any RV.</h1>
      <p className="preview-lead">
        Type or speak a unit, model, or lot question. The summary comes back with specs,
        recalls, ratings, and what is on the lot.
      </p>

      <form
        className="preview-ask"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(query);
        }}
      >
        <textarea
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="31Z, Lineage 31ZW, or any RV question"
          aria-label="Ask about an RV"
        />
        <div className="preview-actions">
          <button type="submit" className="preview-btn" disabled={busy || !query.trim()}>
            {busy ? "Working…" : "Ask"}
          </button>
          <button
            type="button"
            className="preview-btn preview-btn-ghost"
            aria-label={listening ? "Stop listening" : "Ask by voice"}
            onClick={() => (listening ? stopListen() : startListen())}
          >
            {listening ? <Square size={18} /> : <Mic size={18} />}
          </button>
        </div>
      </form>

      {busy ? <p className="preview-status">Building the full summary…</p> : null}
      {error ? <p className="preview-status">{error}</p> : null}

      {summary ? (
        <article className="preview-card" data-preview-summary="">
          <h2>{summary.headline}</h2>
          <p>{summary.overview}</p>

          <h3>On the lot</h3>
          <p className="preview-meta">Stock, price, and status come from the saved lot sheet only.</p>
          {summary.lot.units.length ? (
            summary.lot.units.map((unit) => (
              <div className="preview-unit" key={unit.stock_number || unit.title}>
                <strong>{unit.title}</strong>
                <div className="preview-meta">
                  Stock {unit.stock_number || "not listed"} · {formatPreviewPrice(unit)} ·{" "}
                  {unit.lot_status || "status not listed"}
                  {unit.location ? ` · ${unit.location}` : ""}
                </div>
                {unit.price ? (
                  <button
                    type="button"
                    className="preview-btn preview-btn-ghost preview-unit-cal"
                    onClick={() =>
                      setCalSeed({
                        price: unit.price!,
                        label: unit.title,
                        token: Date.now(),
                      })
                    }
                  >
                    Payment for this unit
                  </button>
                ) : null}
              </div>
            ))
          ) : (
            <p>{summary.lot.summary}</p>
          )}
          {summary.lot.featureConfirmed != null ? (
            <p className="preview-meta">
              Spec sheet confirms the asked feature on {summary.lot.featureConfirmed} unit
              {summary.lot.featureConfirmed === 1 ? "" : "s"}.
            </p>
          ) : null}

          <h3>Specs</h3>
          {summary.specs.length ? (
            summary.specs.map((row) => (
              <p key={row.label}>
                <span className="preview-meta">{row.label}: </span>
                {row.value}
              </p>
            ))
          ) : (
            <p>No catalog specs were found for this ask.</p>
          )}

          <h3>Recalls</h3>
          {summary.recalls.length ? (
            summary.recalls.map((recall) => (
              <p key={recall.campaignNumber || recall.summary}>
                {recall.campaignNumber} · {recall.component}: {recall.summary}
              </p>
            ))
          ) : (
            <p>{summary.recallNote || "No NHTSA recalls were returned."}</p>
          )}

          <h3>Ratings and reviews</h3>
          {summary.ratings ? (
            <p>
              Quality {summary.ratings.quality}. Satisfaction {summary.ratings.satisfaction}.{" "}
              {summary.ratings.caption}
              {summary.ratings.sourceUrl ? (
                <>
                  {" "}
                  <a href={summary.ratings.sourceUrl} target="_blank" rel="noreferrer">
                    {summary.ratings.sourceName}
                  </a>
                </>
              ) : null}
            </p>
          ) : (
            <p>No owner-review rating cleared the sample floor.</p>
          )}

          {summary.research.notes ? (
            <>
              <h3>Research notes</h3>
              <p>{summary.research.notes}</p>
            </>
          ) : (
            <>
              <h3>Research notes</h3>
              <p>{summary.research.reason || "Web research did not return notes."}</p>
            </>
          )}

          <h3>Sources</h3>
          <ul>
            {summary.sources.map((source) => (
              <li key={source}>
                {/^https?:\/\//.test(source) ? (
                  <a href={source} target="_blank" rel="noreferrer">
                    {source}
                  </a>
                ) : (
                  source
                )}
              </li>
            ))}
          </ul>

          {summary.gaps.length ? (
            <>
              <h3>Not found</h3>
              {summary.gaps.map((gap) => (
                <p key={gap}>{gap}</p>
              ))}
            </>
          ) : null}

          <div className="preview-tools">
            <button type="button" className="preview-btn" onClick={() => void sendPdf()}>
              Send PDF
            </button>
            {summary.calPrice ? (
              <button
                type="button"
                className="preview-btn preview-btn-ghost"
                onClick={() =>
                  setCalSeed({
                    price: summary.calPrice!,
                    label: summary.calLabel,
                    token: Date.now(),
                  })
                }
              >
                Payment calculator
              </button>
            ) : null}
          </div>
          {pdfNote ? <p className="preview-status">{pdfNote}</p> : null}
        </article>
      ) : null}

      {calSeed ? <PreviewCalHost seed={calSeed} onClose={() => setCalSeed(null)} /> : null}
    </div>
  );
}
