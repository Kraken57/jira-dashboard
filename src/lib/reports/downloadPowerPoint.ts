import type { RawFeedPayload } from "@/lib/jira/types";
import { buildPowerPointReport, powerPointMetrics, type PowerPointMetric, type PowerPointMetricKey } from "./powerPointMetrics";

export async function downloadPowerPointReport(feed: RawFeedPayload) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const report = buildPowerPointReport(feed);
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = `${report.quarter} · Sprint Performance`;
  deck.subject = "All-pod Jira sprint performance";
  const snapshot = new Date(feed.fetchedAt).toISOString().slice(0, 10);

  const metrics: [PowerPointMetricKey, PowerPointMetric][] = Object.entries(powerPointMetrics) as
    [PowerPointMetricKey, PowerPointMetric][];
  metrics.forEach(([key, metric], index) => {
    const slide = deck.addSlide();
    const navy = "142F4C";
    const muted = "52657A";
    const regular = { fontFace: "Aptos", color: navy, margin: 0 };
    slide.background = { color: "FFFFFF" };
    slide.addText(`${report.quarter}  /  SPRINT PERFORMANCE`, {
      ...regular, x: 0.55, y: 0.43, w: 12.2, h: 0.25, fontSize: 12, bold: true, color: "185C85",
    });
    slide.addText(metric.title, {
      ...regular, x: 0.55, y: 0.78, w: 12.2, h: 0.62, fontSize: 30, bold: true,
    });
    slide.addShape(deck.ShapeType.rect, {
      x: 9.02, y: 1.65, w: 3.77, h: 5.1, fill: { color: "EFF5FA" }, line: { color: "EFF5FA" },
    });
    const info = [
      { label: "How it’s calculated", text: metric.formula, y: 1.95, height: 1.18 },
      { label: "Pods included", text: report.pods.join(", ") || "N/A", y: 3.55, height: 0.46 },
      { label: "Sprints included", text: report.sprints.map((sprint) => sprint.label).join(", ") || "N/A", y: 4.36, height: 0.75 },
      { label: "Review", text: metric.review, y: 5.58, height: 0.69 },
    ];
    for (const { label, text, y, height } of info) {
      slide.addText(label, { ...regular, x: 9.25, y, w: 3.3, h: 0.23, fontSize: 13, bold: true });
      slide.addText(text, {
        ...regular, x: 9.25, y: y + 0.3, w: 3.3, h: height, fontSize: 13, color: muted, valign: "top", fit: "shrink",
      });
    }

    const labels = report.sprints.map((sprint) => sprint.label);
    const values = new Array<number>(labels.length);
    report.sprints.forEach((sprint, i) => {
      const value = sprint.metrics[key];
      if (value !== null) values[i] = value;
    });
    const hasValues = key === "density"
      ? report.sprints.some((sprint) => sprint.metrics.densityStories !== null)
      : values.some(Number.isFinite);
    if (hasValues) {
      const series: { name: string; labels: string[]; values: number[] }[] = key === "density"
        ? [
            { name: "Total stories", labels, values: report.sprints.map((sprint) => sprint.metrics.densityStories ?? 0) },
            { name: "Distinct QA bugs", labels, values: report.sprints.map((sprint) => sprint.metrics.densityBugs ?? 0) },
          ]
        : key === "coverage"
          ? [
            { name: "Total test cases", labels, values: report.sprints.map((sprint) => sprint.metrics.coverageTotal ?? 0) },
            { name: "Completed latest runs", labels, values },
          ]
          : [{ name: metric.unit, labels, values }];
      if (metric.target !== undefined) {
        const target = metric.target;
        series.push({ name: "8-hour benchmark", labels, values: labels.map(() => target) });
      }
      slide.addChart(metric.chart === "bar" ? deck.ChartType.bar : deck.ChartType.line, series, {
        x: 0.52, y: 1.65, w: 8.2, h: 4.63,
        chartColors: key === "density" ? ["7AA5C2", "C05A4A"]
          : key === "coverage" ? ["7AA5C2", "146C94"]
          : metric.target === undefined ? ["146C94"] : ["146C94", "A05826"],
        barDir: "col", barGrouping: "clustered",
        lineSize: 2.6, lineDataSymbol: "circle", lineDataSymbolSize: 5,
        catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, valAxisMinVal: 0,
        valGridLine: { color: "DBE5EF", size: 1 },
        valAxisLabelFormatCode: metric.percent ? "0%" : "#,##0.##",
        showCatAxisTitle: true, catAxisTitle: "Sprint", catAxisTitleFontSize: 11,
        showValAxisTitle: true, valAxisTitle: metric.unit, valAxisTitleFontSize: 11,
        showLegend: metric.target !== undefined || key === "coverage" || key === "density", legendPos: "b", legendFontSize: 10, displayBlanksAs: "gap",
      });
    } else {
      slide.addText(report.sprints.length ? "N/A — No reportable values for this KPI." : "N/A — No PI3 sprints in the Jira snapshot.", {
        ...regular, x: 0.63, y: 1.65, w: 8.02, h: 4.6, align: "center", fontSize: 19,
        fill: { color: "F5F8FB" }, color: muted,
      });
    }

    const missing = report.sprints.filter((sprint) => sprint.metrics[key] === null);
    if (hasValues && missing.length) {
      slide.addText(`N/A: ${missing.map((sprint) => sprint.label).join(", ")}`, {
        ...regular, x: 0.7, y: 6.35, w: 8, h: 0.34, fontSize: 11, color: muted, fit: "shrink",
      });
    }
    slide.addText(`Jira snapshot · ${snapshot}`, {
      ...regular, x: 0.55, y: 7.03, w: 9, h: 0.22, fontSize: 10, color: muted,
    });
    slide.addText(`${index + 1} / ${metrics.length}`, {
      ...regular, x: 11.7, y: 7.03, w: 1.08, h: 0.22, align: "right", fontSize: 10, color: muted,
    });
    const format = new Intl.NumberFormat("en", { style: metric.percent ? "percent" : "decimal", maximumFractionDigits: 2 });
    slide.addNotes(report.sprints.map((sprint) => {
      const value = sprint.metrics[key];
      return `${sprint.label} · ${sprint.dates ?? "Dates not set"} · ${value === null ? "N/A" : format.format(value)}`;
    }).join("\n"));
  });

  await deck.writeFile({
    fileName: `jira-sprint-performance-${report.quarter.replace(/[^\w]+/g, "-")}-${snapshot}.pptx`,
    compression: true,
  });
}
