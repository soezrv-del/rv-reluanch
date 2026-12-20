import { REPORT_MARK_URL, reportHighlightPills, type ShareReport } from "@/lib/rv/shareReport";

export function ShareReportPage({
  report,
  pending,
  missing,
}: {
  report: ShareReport | null;
  pending?: boolean;
  missing?: string;
}) {
  return (
    <main className="report-page" data-report-page data-report-ready={report ? "1" : undefined}>
      <header className="report-band">
        <img src={REPORT_MARK_URL} alt="RvFOX" className="report-logo" />
        <div className="min-w-0 flex-1">
          <p className="report-brand">RvFOX</p>
          <p className="report-eyebrow">{report?.eyebrow ?? "Vehicle report"}</p>
        </div>
        {report ? <p className="report-date">{report.generatedLabel}</p> : null}
      </header>

      {pending ? (
        <p className="report-status">Opening report…</p>
      ) : null}

      {missing ? <p className="report-status">{missing}</p> : null}

      {report ? (
        <article className="report-sheet">
          <h1 className="report-title">{report.title}</h1>
          {report.photoUrl ? (
            <img src={report.photoUrl} alt="" className="report-hero" />
          ) : null}
          {report.headlines.length ? (
            <dl className="report-headlines">
              {report.headlines.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {reportHighlightPills(report).length ? (
            <ul className="report-pills" aria-label="Highlights">
              {reportHighlightPills(report).map((pill) => (
                <li key={pill.label} className="report-pill-badge" data-tone={pill.tone}>
                  <span>{pill.label}</span> {pill.value}
                </li>
              ))}
            </ul>
          ) : null}
          {report.sections.map((section) => (
            <section key={section.title} className="report-section">
              <h2>{section.title}</h2>
              <dl>
                {section.rows.map((row) => (
                  <div key={`${section.title}-${row.label}`}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <footer className="report-foot">
            <p>{report.footerNote} · Page 1 of 1</p>
          </footer>
        </article>
      ) : null}
    </main>
  );
}
