import type { RawFeedPayload } from "@/lib/jira/types";
import { buildPowerPointReport, powerPointMetrics, type PowerPointMetric, type PowerPointMetricKey, type PowerPointPi } from "./powerPointMetrics";

export async function downloadPowerPointReport(feed: RawFeedPayload, pi: PowerPointPi = 3) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const report = buildPowerPointReport(feed, pi);
  if (pi === 4 && !report.sprints.length) return false;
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
    slide.addText(`${key === "coverage" && pi === 3 ? "SPRINT 4" : report.quarter}  /  SPRINT PERFORMANCE`, {
      ...regular, x: 0.55, y: 0.43, w: 12.2, h: 0.25, fontSize: 12, bold: true, color: "185C85",
    });
    slide.addText(metric.title, {
      ...regular, x: 0.55, y: 0.78, w: 12.2, h: 0.62, fontSize: 30, bold: true,
    });
    slide.addShape(deck.ShapeType.rect, {
      x: 9.02, y: 1.65, w: 3.77, h: 5.1, fill: { color: "EFF5FA" }, line: { color: "EFF5FA" },
    });
    const coverage = pi === 3 ? [
      { pod: "DTP", done: 8, total: 10 },
      { pod: "DTR", done: 12, total: 17 },
      { pod: "SRG", done: 5, total: 21 },
      { pod: "ERP", done: 4, total: 5 },
    ] : [];
    const isCoverage = key === "coverage";
    const isEfficiency = key === "efficiency";
    const labels = isCoverage ? coverage.map((row) => row.pod)
      : isEfficiency ? report.podEfficiency.map((row) => row.pod)
      : report.sprints.map((row) => row.label);
    const rawValues = isCoverage ? coverage.map((row) => row.done / row.total)
      : isEfficiency ? report.podEfficiency.map((row) => row.hoursPerStoryPoint)
      : report.sprints.map((row) => row.metrics[key]);
    const values = (raw: (number | null)[]) => {
      const result = new Array<number>(raw.length);
      raw.forEach((value, i) => { if (value !== null) result[i] = value; });
      return result;
    };
    const percent = metric.percent || isCoverage;
    const format = (value: number | null) => value === null ? "N/A"
      : new Intl.NumberFormat("en", { style: percent ? "percent" : "decimal", maximumFractionDigits: 1 }).format(value);
    const available = rawValues.filter((value): value is number => value !== null);
    const main = { name: key === "density" ? "All pods" : isCoverage ? "Completed QA work items" : metric.unit, labels, values: values(rawValues) };
    const series = [main];
    if (key === "sayDo" && available.length) {
      const average = available.reduce((sum, value) => sum + value, 0) / available.length;
      series.push({ name: "Sprint average", labels, values: labels.map(() => average) });
    }
    const podColors = ["5796C0", "5B9F79", "D69C41", "9075B6", "CB7778", "50A5A5"];
    const podSeries = report.pods.map((pod) => ({
      name: pod, labels, values: values(report.sprints.map((sprint) => sprint.densityByPod[pod] ?? null)),
    }));
    const table = key === "points" ? [
      ["Sprint", "Attributed SP", "Contributors", "Average SP / person"],
      ...report.sprints.map(({ label, metrics }) => [label, format(metrics.pointsTotal), String(metrics.pointsContributorCount), format(metrics.points)]),
    ] : isEfficiency ? [
      ["Pod", "Logged hours¹", "Attributed SP¹", "Hours / SP"],
      ...report.podEfficiency.map((row) => [row.pod, format(row.loggedHours), format(row.points), format(row.hoursPerStoryPoint)]),
    ] : isCoverage ? [
      ["Pod", "Completed", "Total", "Coverage"],
      ...coverage.map((row) => [row.pod, String(row.done), String(row.total), format(row.done / row.total)]),
    ] : key === "density" ? [
      ["Sprint", ...report.pods],
      ...report.sprints.map((sprint) => [
        sprint.label, ...report.pods.map((pod) => format(sprint.densityByPod[pod] ?? null)),
      ]),
    ] : null;
    if (available.length) {
      const options = {
        x: 0.55, y: 1.65, w: 8.2, h: table ? 2.95 : 4.95,
        chartColors: ["146C94", "B56A29"],
        barDir: "col" as const, barGrouping: "clustered" as const,
        lineSize: 2.5, lineDataSymbol: "circle" as const,
        catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, valAxisMinVal: 0,
        valAxisLabelFormatCode: percent ? "0%" : "0.##",
        showValAxisTitle: true, valAxisTitle: isCoverage ? "Completed (%)" : metric.unit,
        showLegend: key === "density" || key === "sayDo",
        legendPos: "b" as const, displayBlanksAs: "gap" as const,
      };
      if (key === "density") {
        // Combo charts supply their data per series. Let PptxGenJS read the third
        // argument for options rather than treating an empty array as options.
        slide.addChart([
          { type: deck.ChartType.bar, data: podSeries, options: { chartColors: podColors } },
          { type: deck.ChartType.line, data: [main], options: { chartColors: ["142F4C"], lineSize: 3 } },
        ], undefined!, options);
      } else {
        slide.addChart(metric.chart === "line" ? deck.ChartType.line : deck.ChartType.bar, series, options);
      }
    } else {
      slide.addText("N/A — No reportable values", { ...regular, x: 0.55, y: 2.7, w: 8.2, h: 0.5, align: "center", fontSize: 18 });
    }
    if (table) {
      const rowHeight = Math.min(0.29, 1.75 / table.length);
      table.forEach((row, i) => {
        const y = 4.75 + i * rowHeight;
        slide.addShape(deck.ShapeType.rect, {
          x: 0.78, y, w: 7.72, h: rowHeight,
          fill: { color: i === 0 ? "185C85" : i % 2 ? "EFF5FA" : "FFFFFF" },
          line: { transparency: 100 },
        });
        const columnWidth = 7.72 / row.length;
        row.forEach((cell, j) => slide.addText(cell, {
          ...regular, x: 0.81 + j * columnWidth, y, w: columnWidth - 0.06, h: rowHeight,
          align: "center", fontSize: 10, bold: i === 0, color: i === 0 ? "FFFFFF" : navy, fit: "shrink",
        }));
      });
    }
    if (key === "density") {
      slide.addText("0 = no QA bugs returned · N/A = no stories or defect data unavailable", {
        ...regular, x: 0.78, y: 6.57, w: 7.72, h: 0.23, fontSize: 9, color: muted,
      });
    }
    if (isEfficiency) {
      slide.addText("¹ Totals include contributors with both logged hours and attributed points.", {
        ...regular, x: 0.78, y: 6.57, w: 7.72, h: 0.23, fontSize: 9, color: muted,
      });
    }
    const ranked = labels.map((label, i) => ({ label, value: rawValues[i] }))
      .filter((row) => row.value !== null)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const highest = ranked[0];
    const lowest = ranked.at(-1);
    const first = labels.findIndex((_, i) => rawValues[i] !== null);
    const last = rawValues.reduce((index, value, i) => value === null ? index : i, -1);
    const latest = rawValues[last];
    const previous = rawValues[first];
    const trend = first !== last && latest !== null && previous !== null
      ? `From ${labels[first]} to ${labels[last]}, the value moved from ${format(previous)} to ${format(latest)}.`
      : `${labels[last]} recorded ${format(latest ?? null)}.`;
    let takeaway = trend;
    const actions: Record<PowerPointMetricKey, string> = {
      points: `Compare attributed points and contributor count for ${labels[first]} and ${labels[last]} to explain the change.`,
      efficiency: `Check whether worklogs are complete for ${highest?.label} before interpreting its hours per point.`,
      sayDo: `Compare committed and delivered points in ${lowest?.label} and check what affected delivery.`,
      velocity: `Review what was delivered in ${labels[last]} before using its point total to plan the next sprint.`,
      density: "Check the Jira bug and story records behind the highest pod ratios before drawing conclusions.",
      coverage: "Review the remaining QA work items with the pod and agree on owners.",
      uat: latest === 0 ? "Confirm the UAT query covers the relevant projects and reporting period." : `Review the UAT defects in ${labels[last]} for scenarios to add to QA testing.`,
      rejection: latest === 0 ? "Confirm the QA defect query and cancellation status match the team’s workflow." : `Use the provided RCA to review cancellations in ${labels[last]}.`,
    };
    if (first < 0) {
      takeaway = "No reportable values were available.";
      actions[key] = "Check the source data and reporting scope before drawing conclusions.";
    } else if (isCoverage) {
      const mostRemaining = [...coverage].sort((a, b) => (b.total - b.done) - (a.total - a.done))[0];
      takeaway = `${mostRemaining.pod} has the most unfinished QA work: ${mostRemaining.total - mostRemaining.done} of ${mostRemaining.total} items.`;
      actions.coverage = `Review the unfinished items with ${mostRemaining.pod} and agree who will complete them.`;
    } else if (isEfficiency && highest && lowest) {
      takeaway = highest.value === lowest.value
        ? `The reportable pods recorded ${format(highest.value)} hours per point.`
        : `${lowest.label} recorded ${format(lowest.value)} hours per point and ${highest.label} recorded ${format(highest.value)}.`;
    } else if (key === "density") {
      const zeroCount = podSeries.reduce((sum, pod) => sum + pod.values.filter((value) => value === 0).length, 0);
      const missingCount = report.pods.length * labels.length - podSeries.reduce((sum, pod) => sum + pod.values.filter(Number.isFinite).length, 0);
      takeaway = `${zeroCount} pod/sprint results had zero QA bugs. ${missingCount} had no calculable ratio.`;
      if (missingCount) actions.density = "Check sprint membership and Jira query coverage for pods marked N/A.";
    }
    const sections = [
      { label: "How it’s calculated", body: metric.formula, y: 1.88, h: 1.55 },
      { label: "Report scope", body: isCoverage
        ? pi === 3 ? "Sprint 4 · supplied QA work-item counts" : "Closed sprints · QA work-item counts unavailable"
        : [pi === 4 ? "Closed sprints" : "", report.pods.join(", ")].filter(Boolean).join(" · ") || "N/A", y: 3.83, h: 0.42 },
      { label: "Key takeaways", body: takeaway, y: 4.61, h: 0.54 },
      { label: "Suggested action", body: actions[key], y: 5.62, h: 0.66 },
    ];
    for (const section of sections) {
      slide.addText(section.label, { ...regular, x: 9.25, y: section.y, w: 3.3, h: 0.25, fontSize: 13, bold: true, color: section.y >= 4.61 ? "185C85" : navy });
      slide.addText(section.body, { ...regular, x: 9.25, y: section.y + 0.31, w: 3.3, h: section.h, fontSize: 12, color: muted, valign: "top", fit: "shrink" });
    }
    slide.addText(key === "coverage" && pi === 3 ? "Source · supplied Sprint 4 counts" : `Jira snapshot · ${snapshot}`, {
      ...regular, x: 0.55, y: 7.03, w: 9, h: 0.22, fontSize: 10, color: muted,
    });
    slide.addText(`${index + 1} / ${metrics.length}`, {
      ...regular, x: 11.7, y: 7.03, w: 1.08, h: 0.22, align: "right", fontSize: 10, color: muted,
    });
    slide.addNotes(`Calculation: ${metric.formula}${key === "rejection" ? "\n" + metric.review : ""}`);
  });

  await deck.writeFile({
    fileName: `jira-sprint-performance-${report.quarter.replace(/[^\w]+/g, "-")}-${snapshot}.pptx`,
    compression: true,
  });
  return true;
}
