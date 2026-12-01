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

    const isPodEfficiency = key === "efficiency";
    const podEfficiency = report.podEfficiency ?? [];
    const labels = isPodEfficiency ? podEfficiency.map((pod) => pod.pod) : report.sprints.map((sprint) => sprint.label);
    const values = new Array<number>(labels.length);
    if (isPodEfficiency) {
      podEfficiency.forEach((pod, i) => { if (pod.hoursPerStoryPoint !== null) values[i] = pod.hoursPerStoryPoint; });
    } else {
      report.sprints.forEach((sprint, i) => {
        const value = sprint.metrics[key];
        if (value !== null) values[i] = value;
      });
    }
    const hasValues = values.some(Number.isFinite);
    if (hasValues) {
      const pointsSlide = key === "points";
      const series: { name: string; labels: string[]; values: number[] }[] = key === "coverage"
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
        x: 0.52, y: 1.65, w: 8.2, h: pointsSlide ? 3.05 : 4.63,
        chartColors: key === "density" ? ["C05A4A"]
          : key === "coverage" ? ["7AA5C2", "146C94"]
          : metric.target === undefined ? ["146C94"] : ["146C94", "A05826"],
        barDir: "col", barGrouping: "clustered",
        lineSize: 2.6, lineDataSymbol: "circle", lineDataSymbolSize: 5,
        catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, valAxisMinVal: 0,
        valGridLine: { color: "DBE5EF", size: 1 },
        valAxisLabelFormatCode: metric.percent ? "0%" : "#,##0.##",
        showCatAxisTitle: true, catAxisTitle: isPodEfficiency ? "Pod" : "Sprint", catAxisTitleFontSize: 11,
        showValAxisTitle: true, valAxisTitle: metric.unit, valAxisTitleFontSize: 11,
        showLegend: metric.target !== undefined || key === "coverage", legendPos: "b", legendFontSize: 10, displayBlanksAs: "gap",
      });
      if (pointsSlide) {
        const tableTop = 4.9;
        const rowHeight = Math.min(0.24, 1.72 / Math.max(report.sprints.length, 1));
        const headerHeight = 0.24;
        slide.addText("Sprint", { ...regular, x: 0.62, y: tableTop, w: 2.2, h: headerHeight, fontSize: 10, bold: true });
        slide.addText("Total attributed SP", { ...regular, x: 3.0, y: tableTop, w: 2.1, h: headerHeight, fontSize: 10, bold: true, align: "right" });
        slide.addText("Contributors", { ...regular, x: 5.28, y: tableTop, w: 1.25, h: headerHeight, fontSize: 10, bold: true, align: "right" });
        slide.addText("Average SP / contributor", { ...regular, x: 6.52, y: tableTop, w: 2.05, h: headerHeight, fontSize: 10, bold: true, align: "right", fit: "shrink" });
        report.sprints.forEach((sprint, row) => {
          const y = tableTop + headerHeight + row * rowHeight;
          const shaded = row % 2 === 1;
          if (shaded) slide.addShape(deck.ShapeType.rect, { x: 0.58, y: y - 0.01, w: 8.03, h: rowHeight, fill: { color: "F1F5F9" }, line: { color: "F1F5F9" } });
          slide.addText(sprint.label, { ...regular, x: 0.62, y, w: 2.2, h: rowHeight, fontSize: 9 });
          slide.addText(sprint.metrics.pointsTotal === null ? "N/A" : sprint.metrics.pointsTotal.toFixed(1), { ...regular, x: 3.0, y, w: 2.1, h: rowHeight, fontSize: 9, align: "right" });
          slide.addText(sprint.metrics.pointsContributorCount === null ? "N/A" : String(sprint.metrics.pointsContributorCount), { ...regular, x: 5.28, y, w: 1.25, h: rowHeight, fontSize: 9, align: "right" });
          slide.addText(sprint.metrics.points === null ? "N/A" : sprint.metrics.points.toFixed(1), { ...regular, x: 6.52, y, w: 2.05, h: rowHeight, fontSize: 9, align: "right" });
        });
      }
    } else {
      slide.addText(report.sprints.length ? "N/A — No reportable values for this KPI." : "N/A — No PI3 sprints in the Jira snapshot.", {
        ...regular, x: 0.63, y: 1.65, w: 8.02, h: 4.6, align: "center", fontSize: 19,
        fill: { color: "F5F8FB" }, color: muted,
      });
    }

    const missingLabels = isPodEfficiency
      ? podEfficiency.filter((pod) => pod.hoursPerStoryPoint === null).map((pod) => pod.pod)
      : report.sprints.filter((sprint) => sprint.metrics[key] === null).map((sprint) => sprint.label);
    if (hasValues && missingLabels.length && key !== "points") {
      slide.addText(`N/A: ${missingLabels.join(", ")}`, {
        ...regular, x: 0.7, y: 6.35, w: 8, h: 0.34, fontSize: 11, color: muted, fit: "shrink",
      });
    }
    slide.addText(`Jira snapshot · ${snapshot}`, {
      ...regular, x: 0.55, y: 7.03, w: 9, h: 0.22, fontSize: 10, color: muted,
    });
    slide.addText(`${index + 1} / ${metrics.length}`, {
      ...regular, x: 11.7, y: 7.03, w: 1.08, h: 0.22, align: "right", fontSize: 10, color: muted,
    });
    slide.addNotes(`Calculation: ${metric.formula}`);
  });

  await deck.writeFile({
    fileName: `jira-sprint-performance-${report.quarter.replace(/[^\w]+/g, "-")}-${snapshot}.pptx`,
    compression: true,
  });
}
