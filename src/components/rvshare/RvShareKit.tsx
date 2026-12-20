import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  FileText,
  Landmark,
  Link2,
  MessageCircle,
  Minus,
  Plus,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { useAccessOptional } from "@/components/access/AccessProvider";
import {
  readStoredFirstName,
  readStoredPhone,
} from "@/lib/access/client";
import { ACCESS_PHONE_CHANGED_EVENT } from "@/lib/access/constants";
import { cn } from "@/lib/utils";
import {
  ratingFor,
  useCatalogReady,
  type RVResult,
} from "@/lib/rv/catalog";
import {
  DOWN_PRESETS,
  formatMoney,
  TERM_PRESETS,
  defaultAprForTerm,
} from "@/lib/rv/rvCal";
import { hapticLight, hapticSuccess } from "@/lib/haptics";
import { useShellNavOptional } from "@/components/shell/ShellNavContext";
import {
  buildSuitePitch,
  brochureSpecGroups,
  brochureSummary,
  lifestylePitch,
  DEFAULT_SHARE_INCLUDE,
  DEFAULT_SHARE_MARKET_LINES,
  defaultMarketFor,
  defaultPaymentFor,
  hydrateShareCoachResult,
  hasSelectedMarketLines,
  resolveFaxShareContact,
  kitStrengths,
  lifestyleImageFor,
  paymentBreakdown,
  RATE_UPDATED_FLASH,
  RATE_UPDATED_FLASH_MS,
  SHARE_MARKET_LINE_DEFS,
  shareOrCopy,
  sharePaymentAfterTermDown,
  sharePaymentPricePills,
  sharePowerLines,
  type ShareInclude,
  type ShareMarket,
  type ShareMarketLines,
  type SharePayment,
} from "@/lib/rv/shareKit";
import { buildFactsShareReport } from "@/lib/rv/shareReport";
import {
  coachQuoteLabel,
  loadCoachPaymentQuote,
  withCoachPayment,
  type CoachPaymentQuote,
} from "@/lib/rv/coachPaymentQuote";
import { shareReportLink, shareReportPdfFile } from "@/lib/rv/shareReportSend";
import {
  fetchRvVideos,
  peekRvVideoSession,
  shareVideoForCoach,
  shouldShowRvVideoPrompt,
  subscribeRvVideoSession,
  type RvVideoCoach,
} from "@/lib/rv/rvVideos";

function parseMoney(raw: string): number {
  const n = Number(String(raw).replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function MoneyField({
  label,
  value,
  onChange,
  shareOn,
  onShareToggle,
  shareName,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  shareOn?: boolean;
  onShareToggle?: () => void;
  shareName?: string;
}) {
  const pickName = shareName || label.toLowerCase();
  return (
    <div
      className={cn(
        "rounded-[var(--radius-md)]",
        onShareToggle && shareOn && "ring-1 ring-sky-300/35",
      )}
    >
      <div
        className={cn(
          "mb-1 flex items-center justify-between gap-1",
          onShareToggle && "min-h-11",
        )}
      >
        <span className="text-[9px] font-bold tracking-wide text-white/70">
          {label}
        </span>
        {onShareToggle ? (
          <button
            type="button"
            aria-pressed={!!shareOn}
            aria-label={shareOn ? `Remove ${pickName}` : `Include ${pickName}`}
            onClick={onShareToggle}
            className={cn(
              "inline-flex size-11 shrink-0 items-center justify-center rounded-full border",
              shareOn
                ? "border-sky-300/40 bg-sky-400/15 text-sky-50"
                : "border-white/20 bg-white/5 text-white/70",
            )}
          >
            {shareOn ? (
              <Minus className="size-4" aria-hidden />
            ) : (
              <Plus className="size-4" aria-hidden />
            )}
          </button>
        ) : null}
      </div>
      <input
        aria-label={label}
        inputMode="numeric"
        value={value ? value.toLocaleString("en-US") : ""}
        onChange={(e) => onChange(parseMoney(e.target.value))}
        className="glass-field min-h-11 w-full rounded-[var(--radius-md)] px-2.5 py-2.5 text-[13px] font-bold tabular-nums text-white outline-none [color-scheme:dark]"
      />
    </div>
  );
}

function DraftNumberField({
  label,
  value,
  onChange,
  prefix,
  suffix,
  min,
  max,
  decimals = 2,
  aside,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  prefix?: string;
  suffix?: string;
  min?: number;
  max?: number;
  decimals?: number;
  aside?: ReactNode;
}) {
  const format = (n: number) =>
    Number.isFinite(n) ? n.toFixed(decimals) : "";
  const [text, setText] = useState(() => format(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (focused) return;
    setText(
      Number.isFinite(value)
        ? value.toFixed(decimals)
        : "",
    );
  }, [value, focused, decimals]);

  const commit = (raw: string, clamp: boolean) => {
    const n = Number.parseFloat(raw.replace(/[^\d.]/g, ""));
    if (!Number.isFinite(n)) return;
    let next = n;
    if (clamp) {
      if (min != null) next = Math.max(min, next);
      if (max != null) next = Math.min(max, next);
    }
    const f = 10 ** decimals;
    next = Math.round(next * f) / f;
    onChange(next);
  };

  return (
    <label className="block">
      <span className="mb-1 flex min-h-3 items-center justify-between gap-2 text-[9px] font-bold tracking-wide text-white/70">
        {label}
        {aside}
      </span>
      <div className="glass-field flex min-h-11 items-center gap-1 rounded-[var(--radius-md)] px-2.5">
        {prefix ? (
          <span className="text-[13px] font-bold text-white/70">{prefix}</span>
        ) : null}
        <input
          aria-label={label}
          inputMode="decimal"
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commit(text, true);
          }}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d.]/g, "");
            setText(raw);
            commit(raw, false);
          }}
          className="w-full bg-transparent py-2.5 text-[13px] font-bold tabular-nums text-white outline-none [color-scheme:dark]"
        />
        {suffix ? (
          <span className="shrink-0 text-[12px] font-bold text-white/60">
            {suffix}
          </span>
        ) : null}
      </div>
    </label>
  );
}

function NativeSelect<T extends string | number>({
  "aria-label": ariaLabel,
  value,
  options,
  onChange,
  parse,
}: {
  "aria-label": string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  parse: (raw: string) => T;
}) {
  return (
    <div className="relative">
      <select
        aria-label={ariaLabel}
        value={String(value)}
        onChange={(e) => onChange(parse(e.target.value))}
        className="glass-field min-h-11 w-full cursor-pointer appearance-none rounded-[var(--radius-md)] px-2 py-2.5 pr-7 text-center text-[13px] font-bold tabular-nums text-white outline-none [color-scheme:dark]"
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-1.5 top-1/2 size-3.5 -translate-y-1/2 text-sky-200"
        aria-hidden
      />
    </div>
  );
}

const SHARE_SECTIONS: { id: keyof ShareInclude; label: string }[] = [
  { id: "rating", label: "Rating" },
  { id: "market", label: "Market prices" },
  { id: "payment", label: "Payment" },
  { id: "lifestyle", label: "Lifestyle" },
  { id: "strengths", label: "Strengths" },
  { id: "notes", label: "Notes" },
  { id: "powertrain", label: "Powertrain" },
  { id: "weights", label: "Weights" },
  { id: "dimensions", label: "Dimensions" },
  { id: "living", label: "Living" },
  { id: "tanks", label: "Tanks" },
  { id: "power", label: "Power" },
  { id: "chassisGear", label: "Chassis gear" },
  { id: "garage", label: "Garage" },
];

function SectionToggle({
  title,
  name,
  on,
  onToggle,
  children,
}: {
  title: string;
  name?: string;
  on: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const label = name || title;
  return (
    <div className="space-y-2">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <p className="text-[9px] font-bold tracking-[0.16em] text-white/70">
          {title}
        </p>
        <button
          type="button"
          aria-pressed={on}
          aria-label={on ? `Remove ${label}` : `Include ${label}`}
          onClick={onToggle}
          className={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full border",
            on
              ? "border-sky-300/40 bg-sky-400/15 text-sky-50"
              : "border-white/20 bg-white/5 text-white/70",
          )}
        >
          {on ? (
            <Minus className="size-4" aria-hidden />
          ) : (
            <Plus className="size-4" aria-hidden />
          )}
        </button>
      </div>
      {on ? children : null}
    </div>
  );
}

/** Brochure Share kit — lives inline at the bottom of a Facts report. */
export function RvShareKit({
  result,
  onAskGrok,
}: {
  result: RVResult;
  onAskGrok?: () => void;
}) {
  const nav = useShellNavOptional();
  const access = useAccessOptional();
  const [storedIdentity, setStoredIdentity] = useState(() => ({
    name: typeof window === "undefined" ? "" : readStoredFirstName(),
    phone: typeof window === "undefined" ? "" : readStoredPhone(),
  }));

  useEffect(() => {
    const sync = () =>
      setStoredIdentity({
        name: readStoredFirstName(),
        phone: readStoredPhone(),
      });
    sync();
    window.addEventListener(ACCESS_PHONE_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ACCESS_PHONE_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const session = access ?? nav?.accessSession ?? null;
  const contact = useMemo(
    () => resolveFaxShareContact(session, storedIdentity),
    [session, storedIdentity],
  );
  const { ready: catalogReady } = useCatalogReady();
  const [include, setInclude] = useState<ShareInclude>(DEFAULT_SHARE_INCLUDE);
  const [payment, setPayment] = useState<SharePayment>({
    price: 150000,
    downPct: 10,
    termMonths: 144,
    apr: defaultAprForTerm(144),
  });
  const [marketEdit, setMarketEdit] = useState<ShareMarket>({
    tradeIn: 0,
    retailLow: 0,
    retailHigh: 0,
    msrpLo: 0,
    msrpHi: 0,
  });
  const [marketLines, setMarketLines] = useState<ShareMarketLines>(
    DEFAULT_SHARE_MARKET_LINES,
  );
  const [status, setStatus] = useState<string | null>(null);
  const [strengthDraft, setStrengthDraft] = useState<string[]>([]);
  const [strengthsLocked, setStrengthsLocked] = useState(false);
  const [ratingEdit, setRatingEdit] = useState<number | null>(null);
  const [rateUpdated, setRateUpdated] = useState(false);
  const rateFlashTimer = useRef<number | null>(null);
  const statusTimer = useRef<number | null>(null);
  const shareRootRef = useRef<HTMLElement>(null);
  const [includeVideo, setIncludeVideo] = useState(false);
  const [videoTick, setVideoTick] = useState(0);

  const selected = useMemo(
    () => hydrateShareCoachResult(result),
    [result, catalogReady],
  );

  const videoCoach = useMemo<RvVideoCoach | null>(() => {
    if (!selected) return null;
    return {
      year: selected.year,
      make: selected.make,
      model: selected.model,
      floorplan: selected.floorplan,
      type: selected.data.type,
    };
  }, [selected]);

  const shareVideo = useMemo(() => {
    if (!videoCoach || !shouldShowRvVideoPrompt(videoCoach)) return null;
    return shareVideoForCoach(videoCoach);
  }, [videoCoach, videoTick]);

  useEffect(() => subscribeRvVideoSession(() => setVideoTick((n) => n + 1)), []);

  useEffect(() => {
    if (!selected) return;
    setPayment(defaultPaymentFor(selected));
    setMarketEdit(defaultMarketFor(selected));
    setMarketLines(DEFAULT_SHARE_MARKET_LINES);
    setStrengthsLocked(false);
    setRatingEdit(null);
    setRateUpdated(false);
    setIncludeVideo(false);
  }, [selected]);

  useEffect(() => {
    if (!videoCoach || !shouldShowRvVideoPrompt(videoCoach)) return;
    if (peekRvVideoSession(videoCoach)) return;
    const el = shareRootRef.current;
    const probe = () => {
      void fetchRvVideos(videoCoach);
    };
    if (!el || typeof IntersectionObserver === "undefined") {
      probe();
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((row) => row.isIntersecting)) return;
        probe();
        io.disconnect();
      },
      { root: null, rootMargin: "120px 0px", threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [videoCoach]);

  const catalogRating = useMemo(
    () =>
      selected ? ratingFor(selected.make, selected.model, selected.year) : 0,
    [selected],
  );
  const ratingValue = ratingEdit ?? catalogRating;

  useEffect(() => {
    if (!selected || strengthsLocked) return;
    setStrengthDraft(
      kitStrengths(
        selected,
        include.payment ? payment : undefined,
        ratingValue,
        include.rating,
      ),
    );
  }, [selected, include.payment, include.rating, payment, strengthsLocked, ratingValue]);

  const priceOptions = useMemo(
    () => sharePaymentPricePills(marketEdit, formatMoney),
    [marketEdit],
  );

  const flashRateUpdated = useCallback(() => {
    if (rateFlashTimer.current != null) {
      window.clearTimeout(rateFlashTimer.current);
    }
    setRateUpdated(true);
    rateFlashTimer.current = window.setTimeout(() => {
      setRateUpdated(false);
      rateFlashTimer.current = null;
    }, RATE_UPDATED_FLASH_MS);
  }, []);

  useEffect(
    () => () => {
      if (rateFlashTimer.current != null) {
        window.clearTimeout(rateFlashTimer.current);
      }
      if (statusTimer.current != null) {
        window.clearTimeout(statusTimer.current);
      }
    },
    [],
  );

  const applyTermDown = useCallback(
    (patch: { downPct?: number; termMonths?: number }) => {
      const { next, autoRateChanged } = sharePaymentAfterTermDown(
        payment,
        patch,
        defaultAprForTerm,
      );
      setPayment(next);
      if (autoRateChanged) flashRateUpdated();
    },
    [payment, flashRateUpdated],
  );

  const specGroups = useMemo(
    () => (selected ? brochureSpecGroups(selected) : []),
    [selected],
  );
  const powerLines = useMemo(() => {
    const g = specGroups.find((x) => x.id === "powertrain");
    if (!g) return [];
    const hp = g.rows.find((r) => r.label === "Horsepower")?.value;
    const tq = g.rows.find((r) => r.label === "Torque")?.value;
    return sharePowerLines(hp, tq);
  }, [specGroups]);
  const summary = useMemo(
    () => (selected ? brochureSummary(selected) : { pitch: "", features: [] }),
    [selected],
  );
  const marketNeedsPick = include.market && !hasSelectedMarketLines(marketLines);

  const [quoteTick, setQuoteTick] = useState(0);
  useEffect(() => {
    const bump = () => setQuoteTick((n) => n + 1);
    window.addEventListener("storage", bump);
    window.addEventListener("focus", bump);
    return () => {
      window.removeEventListener("storage", bump);
      window.removeEventListener("focus", bump);
    };
  }, []);

  // Payment section ON: use the quote the Loan Calculator saved for this coach.
  const loan = useMemo(() => paymentBreakdown(payment), [payment]);

  const savedQuote = useMemo(() => {
    void quoteTick;
    if (!selected || !include.payment) return null;
    return loadCoachPaymentQuote(
      coachQuoteLabel({
        year: selected.year,
        make: selected.make,
        model: selected.model,
        floorplan: selected.floorplan,
      }),
    );
  }, [selected, include.payment, quoteTick]);

  // Payment ON but the calculator was never run for this coach: fall back to
  // the payment entered in this kit so the choice is never silently dropped.
  const shareQuote = useMemo<CoachPaymentQuote | null>(() => {
    if (!selected || !include.payment) return null;
    if (savedQuote) return savedQuote;
    if (!(payment.price > 0) || !(loan.monthly > 0)) return null;
    return {
      label: "",
      price: payment.price,
      downPct: payment.downPct,
      downPayment: loan.down,
      apr: payment.apr,
      termMonths: payment.termMonths,
      monthlyPayment: loan.monthly,
      amountFinanced: loan.financed,
      taxAmount: 0,
      registrationFees: 0,
      totalInterest: loan.interest,
      totalPaid: loan.totalPaid,
      savedAt: 0,
    };
  }, [selected, include.payment, savedQuote, payment, loan]);

  const factsReport = useMemo(() => {
    if (!selected) return null;
    return withCoachPayment(buildFactsShareReport({
      year: selected.year,
      make: selected.make,
      series: selected.model,
      floorplan: selected.floorplan,
      spec: selected.data,
    }), shareQuote);
  }, [selected, shareQuote]);


  const toggleSection = (id: keyof ShareInclude) => {
    setInclude((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const flash = (msg: string | null) => {
    if (statusTimer.current != null) {
      window.clearTimeout(statusTimer.current);
      statusTimer.current = null;
    }
    setStatus(msg);
    if (msg) {
      statusTimer.current = window.setTimeout(() => {
        setStatus(null);
        statusTimer.current = null;
      }, 2200);
    }
  };

  const [offerShare, setOfferShare] = useState(false);

  const sendKit = () => {
    if (!selected || !factsReport) return;
    void hapticLight();
    setOfferShare((open) => !open);
  };

  const shareFactsLink = async () => {
    if (!factsReport) return;
    const out = await shareReportLink(factsReport);
    if (out === "aborted") return;
    if (out === "copied") {
      hapticSuccess();
      flash("Copied");
    } else if (out === "shared") {
      hapticSuccess();
      flash("Sent");
    } else {
      flash("Couldn’t share");
    }
  };

  const shareFactsPdf = async () => {
    if (!factsReport) return;
    const out = await shareReportPdfFile(factsReport);
    if (out === "aborted") return;
    if (out === "downloaded") {
      hapticSuccess();
      flash("PDF saved");
    } else if (out === "shared") {
      hapticSuccess();
      flash("Sent");
    } else {
      flash("Couldn’t share");
    }
  };

  const sendSuite = async () => {
    flash(null);
    void hapticLight();
    const out = await shareOrCopy({
      title: "RvFOX Pro",
      text: buildSuitePitch(),
    });
    if (out === "shared") {
      hapticSuccess();
      flash("Suite sent");
    } else if (out === "copied") {
      hapticSuccess();
      flash("Suite copied");
    } else if (out !== "cancelled") {
      flash("Couldn’t share");
    }
  };

  const goCal = () => {
    nav?.setTab("rvcal");
  };
  const goGrok = () => {
    if (onAskGrok) {
      onAskGrok();
      return;
    }
    if (!selected) {
      nav?.setTab("rvgrok");
      return;
    }
    nav?.setTab("rvgrok");
  };

  return (
    <section
      ref={shareRootRef}
      id="rv-share-kit"
      data-share-kit
      className="space-y-3"
    >
      <div className="glass-prestige-gold relative overflow-hidden rounded-[1.25rem] p-4">
        <p className="text-[10px] font-bold tracking-[0.16em] text-amber">
          SEND KIT
        </p>
        <p className="mt-1.5 text-[17px] font-bold leading-snug text-white">
          Share
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-white/75">
          Brochure summary — send from this report.
        </p>
        <div className="absolute right-3 top-3 flex size-9 items-center justify-center rounded-full border border-amber/40 bg-amber/15">
          <Share2 className="size-4 text-amber" />
        </div>
      </div>

      {selected ? (
          <section className="space-y-3">
            <p className="px-0.5 text-[10px] font-bold tracking-[0.16em] text-white/90">
              THIS KIT
            </p>
            <article className="glass-prestige overflow-hidden rounded-[var(--radius-2xl)]">
              <div className="relative aspect-[16/9] overflow-hidden">
                <img
                  src={lifestyleImageFor(selected.data.type, selected.data.fuelType, selected.data.chassis)}
                  alt={`${selected.data.type} lifestyle`}
                  className="size-full object-cover object-center"
                  crossOrigin="anonymous"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/10" />
                {include.lifestyle ? (
                  <p className="absolute left-3 top-3 rounded-full bg-black/45 px-2.5 py-1 text-[9px] font-bold tracking-[0.14em] text-sky-100">
                    LIFESTYLE
                  </p>
                ) : null}
                <div className="absolute bottom-3 left-3 right-3">
                  <p className="text-[12px] font-semibold text-sky-200">
                    {selected.year} · {selected.data.type}
                  </p>
                  <h2 className="text-[20px] font-bold leading-tight text-white">
                    {selected.make} {selected.model}
                  </h2>
                  {selected.floorplan ? (
                    <p className="text-[12px] text-white/85">
                      Floorplan {selected.floorplan}
                    </p>
                  ) : null}
                  {powerLines.length ? (
                    <p className="mt-1 text-[12px] font-semibold text-sky-100">
                      {powerLines.filter((l) => l !== "POWER").join(" · ")}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="space-y-3 p-4">
                {summary.pitch || summary.features.length ? (
                  <div className="space-y-1.5">
                    <p className="text-[9px] font-bold tracking-[0.16em] text-white/70">
                      SUMMARY
                    </p>
                    {summary.pitch ? (
                      <p className="text-[13px] font-semibold leading-relaxed text-white">
                        {summary.pitch}
                      </p>
                    ) : null}
                    {summary.features.length ? (
                      <ul className="space-y-1">
                        {summary.features.map((f) => (
                          <li
                            key={f}
                            className="text-[12px] font-semibold leading-snug text-white/90"
                          >
                            {f}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                <SectionToggle
                  title="RATING"
                  name="Rating"
                  on={include.rating}
                  onToggle={() => toggleSection("rating")}
                >
                  <DraftNumberField
                    label="RATING ★"
                    value={ratingValue}
                    onChange={setRatingEdit}
                    min={1}
                    max={5}
                    decimals={1}
                  />
                </SectionToggle>

                <SectionToggle
                  title="MARKET PRICES"
                  name="Market prices"
                  on={include.market}
                  onToggle={() => toggleSection("market")}
                >
                  <div className="space-y-2">
                    {marketNeedsPick ? (
                      <p
                        className="rounded-[var(--radius-md)] border border-amber/35 bg-amber/10 px-3 py-2 text-[11px] leading-relaxed text-amber"
                        role="status"
                      >
                        Choose prices to include.
                      </p>
                    ) : null}
                    <div className="grid grid-cols-2 gap-2">
                      {SHARE_MARKET_LINE_DEFS.map((def) => {
                        const id = def.id;
                        return (
                          <MoneyField
                            key={id}
                            label={def.fieldLabel}
                            shareName={def.name}
                            value={marketEdit[id]}
                            onChange={(amount) =>
                              setMarketEdit((m) => ({ ...m, [id]: amount }))
                            }
                            shareOn={marketLines[id]}
                            onShareToggle={() =>
                              setMarketLines((prev) => ({
                                ...prev,
                                [id]: !prev[id],
                              }))
                            }
                          />
                        );
                      })}
                    </div>
                  </div>
                </SectionToggle>

                <SectionToggle
                  title="PAYMENT"
                  name="Payment"
                  on={include.payment}
                  onToggle={() => toggleSection("payment")}
                >
                  <div className="space-y-2">
                    {/* Locked: Price → pills → Down → Term → Rate → Est. Rate never above down/term. */}
                    <MoneyField
                      label="PRICE"
                      value={payment.price}
                      onChange={(price) => setPayment((p) => ({ ...p, price }))}
                    />
                    {priceOptions.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {priceOptions.map((o) => (
                          <button
                            key={o.value}
                            type="button"
                            onClick={() =>
                              setPayment((p) => ({ ...p, price: o.value }))
                            }
                            className={cn(
                              "min-h-[32px] rounded-full border px-2.5 text-[10px] font-bold",
                              payment.price === o.value
                                ? "border-sky-300/40 bg-sky-400/15 text-sky-50"
                                : "border-white/20 bg-white/5 text-white/70",
                            )}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <label className="block">
                      <span className="mb-1 block text-[9px] font-bold tracking-wide text-white/70">
                        DOWN
                      </span>
                      <NativeSelect
                        aria-label="Down payment percent"
                        value={payment.downPct}
                        options={DOWN_PRESETS.map((n) => ({
                          value: n,
                          label: `${n}%`,
                        }))}
                        parse={(raw) => Number(raw)}
                        onChange={(downPct) => applyTermDown({ downPct })}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[9px] font-bold tracking-wide text-white/70">
                        TERM (YEARS)
                      </span>
                      <NativeSelect
                        aria-label="Loan term years"
                        value={payment.termMonths}
                        options={TERM_PRESETS.map((t) => ({
                          value: t.months,
                          label: t.label,
                        }))}
                        parse={(raw) => Number(raw)}
                        onChange={(termMonths) => applyTermDown({ termMonths })}
                      />
                    </label>
                    <DraftNumberField
                      label="INTEREST RATE"
                      value={payment.apr}
                      onChange={(apr) => setPayment((p) => ({ ...p, apr }))}
                      suffix="%"
                      min={0}
                      max={30}
                      decimals={2}
                      aside={
                        rateUpdated ? (
                          <span
                            role="status"
                            className="text-[9px] font-bold tracking-wide text-sky-200"
                          >
                            {RATE_UPDATED_FLASH}
                          </span>
                        ) : null
                      }
                    />
                    <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-white/15 bg-white/5 px-3 py-2.5">
                      <p className="text-[9px] font-bold tracking-wide text-white/70">
                        EST. / MO
                      </p>
                      <p className="text-[15px] font-black tabular-nums text-sky-100">
                        {formatMoney(loan.monthly)}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        ["Down $", formatMoney(loan.down)],
                        ["Financed", formatMoney(loan.financed)],
                      ].map(([label, val]) => (
                        <div
                          key={label}
                          className="rounded-[var(--radius-md)] border border-white/10 bg-black/20 px-2.5 py-2"
                        >
                          <p className="text-[9px] font-bold tracking-wide text-white/55">
                            {label}
                          </p>
                          <p className="mt-0.5 text-[13px] font-bold tabular-nums text-white">
                            {val}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </SectionToggle>

                <SectionToggle
                  title="LIFESTYLE"
                  name="Lifestyle"
                  on={include.lifestyle}
                  onToggle={() => toggleSection("lifestyle")}
                >
                  <p className="text-[12px] font-semibold leading-relaxed text-white/90">
                    {lifestylePitch(selected.data.type)}
                  </p>
                </SectionToggle>

                {shareVideo ? (
                  <div
                    data-share-video-toggle
                    data-include-video={includeVideo ? "1" : "0"}
                  >
                    <SectionToggle
                      title="INCLUDE VIDEO"
                      name="video"
                      on={includeVideo}
                      onToggle={() => setIncludeVideo((on) => !on)}
                    >
                      <div className="space-y-1">
                        <p className="text-[12px] font-semibold leading-snug text-white/90">
                          {shareVideo.title}
                        </p>
                        <p className="break-all text-[11px] leading-snug text-sky-200">
                          {shareVideo.youtubeUrl}
                        </p>
                      </div>
                    </SectionToggle>
                  </div>
                ) : null}

                <SectionToggle
                  title="STRENGTHS — EDITABLE"
                  name="Strengths"
                  on={include.strengths}
                  onToggle={() => toggleSection("strengths")}
                >
                  <div className="space-y-2">
                    <div className="flex justify-end gap-2">
                      {strengthsLocked ? (
                        <button
                          type="button"
                          onClick={() => setStrengthsLocked(false)}
                          className="text-[10px] font-bold tracking-wide text-sky-200"
                        >
                          Reset
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setStrengthsLocked(true);
                          setStrengthDraft((prev) => [...prev, ""]);
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 text-[10px] font-bold text-white"
                      >
                        <Plus className="size-3" />
                        Add
                      </button>
                    </div>
                    <ul className="space-y-1.5">
                      {strengthDraft.map((s, i) => (
                        <li key={`str-${i}`} className="flex items-start gap-1.5">
                          <input
                            aria-label={`Strength ${i + 1}`}
                            value={s}
                            onChange={(e) => {
                              const v = e.target.value;
                              setStrengthsLocked(true);
                              setStrengthDraft((prev) =>
                                prev.map((row, idx) => (idx === i ? v : row)),
                              );
                            }}
                            className="glass-field min-h-11 flex-1 rounded-[var(--radius-md)] px-2.5 py-2 text-[12px] font-semibold leading-snug text-white outline-none"
                          />
                          <button
                            type="button"
                            aria-label={`Remove strength ${i + 1}`}
                            onClick={() => {
                              setStrengthsLocked(true);
                              setStrengthDraft((prev) =>
                                prev.filter((_, idx) => idx !== i),
                              );
                            }}
                            className="mt-1 flex size-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white/70"
                          >
                            <X className="size-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </SectionToggle>

                {specGroups.map((g) => {
                  const meta = SHARE_SECTIONS.find((s) => s.id === g.id);
                  return (
                    <SectionToggle
                      key={g.id}
                      title={meta?.label.toUpperCase() || g.title}
                      name={meta?.label || g.title}
                      on={include[g.id]}
                      onToggle={() => toggleSection(g.id)}
                    >
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                        {g.rows.map((row) => (
                          <div key={`${g.title}-${row.label}`} className="min-w-0">
                            <dt className="text-[9px] font-bold tracking-wide text-white/50">
                              {row.label}
                            </dt>
                            <dd className="truncate text-[12px] font-semibold text-white">
                              {row.value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </SectionToggle>
                  );
                })}

                <div
                  data-report-signature="1"
                  className="flex aspect-[16/9] flex-col overflow-hidden rounded-[var(--radius-lg)] border border-white/20 bg-[#f4f8fc]"
                >
                  <div className="h-1.5 shrink-0 bg-[#0b1b33]" />
                  <div className="flex min-h-0 flex-1 flex-wrap items-center justify-between gap-4 px-5 py-6">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div
                        aria-hidden
                        className="flex size-12 shrink-0 items-center justify-center rounded-[10px] bg-[#0b1b33] text-[15px] font-black tracking-[0.08em] text-white"
                      >
                        {contact.monogram}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold tracking-[0.2em] text-[#1d6fbf]">
                          {contact.kicker.toUpperCase()}
                        </p>
                        <p
                          data-fax-share-name
                          className="text-[20px] font-black tracking-tight text-[#0b1220]"
                        >
                          {contact.name}
                        </p>
                        <a
                          data-fax-share-phone
                          href={`tel:${contact.tel}`}
                          className="mt-1 inline-block min-h-7 text-[14px] font-bold text-[#0e4f8f] underline decoration-[#1d6fbf] underline-offset-4"
                        >
                          {contact.phone}
                        </a>
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[18px] font-black tracking-tight text-[#0b1220]">
                        Rv<span className="text-[#1d6fbf]">FOX</span> Pro
                      </p>
                      <p className="mt-0.5 text-[9px] font-bold tracking-[0.14em] text-[#c81e1e]">
                        KNOW BEFORE YOU BUY
                      </p>
                    </div>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2 bg-[#0b1b33] px-5 py-3 text-[10px] font-bold tracking-wide text-white/70">
                    <span>Confirm door sticker · PPI · lender</span>
                    <span className="text-sky-300">RvFOX · Powered by Grok</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void sendKit()}
                    aria-expanded={offerShare}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-blue px-4 py-2.5 text-[13px] font-bold text-white"
                  >
                    <Share2 className="size-4" />
                    Share kit
                  </button>
                </div>
                {offerShare ? (
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Share report">
                    <button
                      type="button"
                      data-share-link
                      onClick={() => void shareFactsLink()}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 py-2.5 text-[13px] font-bold text-white"
                    >
                      <Link2 className="size-4" />
                      Share link
                    </button>
                    <button
                      type="button"
                      data-share-pdf
                      onClick={() => void shareFactsPdf()}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 py-2.5 text-[13px] font-bold text-white"
                    >
                      <FileText className="size-4" />
                      Share PDF
                    </button>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={goCal}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-2 text-[11px] font-bold text-white"
                  >
                    <Landmark className="size-3.5" />
                    Finance
                  </button>
                  <button
                    type="button"
                    onClick={goGrok}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-white/15 bg-white/5 px-3 py-2 text-[11px] font-bold text-white"
                  >
                    <MessageCircle className="size-3.5" />
                    Ask Grok
                  </button>
                </div>
              </div>
            </article>
          </section>
        ) : null}

        <section className="glass-prestige overflow-hidden rounded-[1.25rem] p-4">
          <p className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.16em] text-white/90">
            <Sparkles className="size-3.5 text-sky-200" />
            SHARE THE SUITE
          </p>
          <p className="mt-1.5 text-[15px] font-bold text-white">
            Send RvFOX Pro
          </p>
          <button
            type="button"
            onClick={() => void sendSuite()}
            className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-sky-300/35 bg-sky-400/15 px-4 py-2.5 text-[12px] font-bold text-sky-50"
          >
            <Share2 className="size-4" />
            Share suite
          </button>
        </section>

        {status ? (
          <p
            className="pb-1 text-center text-[12px] font-bold tracking-[0.14em] text-sky-100"
            role="status"
          >
            {status}
          </p>
        ) : null}
    </section>
  );
}
