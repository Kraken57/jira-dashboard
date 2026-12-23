import type { RawFeedPayload } from "@/lib/jira/types";
import { buildPowerPointReport, enhancementSlaHours, powerPointMetrics, topEnhancements, type PowerPointMetric, type PowerPointMetricKey, type PowerPointPi } from "./powerPointMetrics";

export async function downloadPowerPointReport(feed: RawFeedPayload, pis: PowerPointPi[]) {
  const reports = pis.map((pi) => ({ ...buildPowerPointReport(feed, pi), pi }));
  if (!reports.length || reports.some((report) => !report.sprints.length)) return false;
  const { default: PptxGenJS } = await import("pptxgenjs");
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  const scope = reports.map((report) => report.quarter).join(" + ");
  deck.title = `${scope} · Sprint Performance`;
  deck.subject = "All-pod Jira sprint performance";
  const snapshot = new Date(feed.fetchedAt).toISOString().slice(0, 10);
  const multiplePis = reports.length > 1;
  const piColors = ["146C94", "537548"];
  const comparisonKeys = ["points", "sayDo", "velocity", "efficiency"] as const;
  const metrics = Object.entries(powerPointMetrics) as [PowerPointMetricKey, PowerPointMetric][];
  const combined = {
    ...reports[0],
    quarter: scope,
    pods: [...new Set(reports.flatMap((report) => report.pods))].sort(),
    sprints: reports.flatMap((report) => report.sprints.map((sprint) => ({
      ...sprint, label: reports.length > 1 ? `PI ${report.pi} · ${sprint.label}` : sprint.label,
    }))),
  };
  const slides = metrics.flatMap<{ key: PowerPointMetricKey; metric: PowerPointMetric; report: typeof combined }>(([key, metric]) => {
    if (key === "points" || key === "sayDo" || key === "velocity" || key === "efficiency") {
      return [{ key, metric: { ...metric, title: `${metric.title} · By Sprint` }, report: combined }];
    }
    return reports.map((report) => ({ key, metric, report }));
  });
  const slideCount = slides.length + comparisonKeys.length + 1;
  slides.forEach(({ key, metric, report }, index) => {
    const { pi } = report;
    const sprintRows = key === "density" ? report.sprints.filter((sprint) => sprint.closed) : report.sprints;
    const slide = deck.addSlide();
    const navy = "142F4C";
    const muted = "52657A";
    const regular = { fontFace: "Aptos", color: navy, margin: 0 };
    slide.background = { color: "FFFFFF" };
    slide.addText(`${key === "coverage" && pi === 3 ? "SPRINT 4" : report.quarter}  /  SPRINT PERFORMANCE`, {
      ...regular, x: 0.55, y: 0.43, w: 12.2, h: 0.25, fontSize: 12, bold: true, color: "185C85",
    });
    slide.addText(metric.title, {
      ...regular, x: 0.55, y: 0.78, w: 12.2, h: 0.62, fontSize: 27, bold: true, fit: "shrink",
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
    const groupedBars = multiplePis && (key === "points" || key === "efficiency" || key === "velocity");
    const splitSayDo = multiplePis && key === "sayDo";
    const sprintLabels = [...new Set(reports.flatMap((entry) => entry.sprints.map((sprint) => sprint.label)))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const sprintsByPi = reports.map((entry) => new Map(entry.sprints.map((sprint) => [sprint.label, sprint])));
    const labels = isCoverage ? coverage.map((row) => row.pod)
      : sprintRows.map((row) => row.label);
    const rawValues = isCoverage ? coverage.map((row) => row.done / row.total)
      : sprintRows.map((row) => row.metrics[key]);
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
    const densityAverage = key === "density" && available.length
      ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
    if (densityAverage !== null) {
      series.push({ name: "Average sprint rate", labels, values: labels.map(() => densityAverage) });
      series.push({ name: "Acceptable rate", labels, values: labels.map(() => 3) });
    }
    const countLabel = (bugs: number | null, stories: number) => bugs === null ? `N/A / ${stories}` : `${bugs} / ${stories}`;
    const sumCounts = (rows: { bugs: number | null; stories: number }[]) =>
      countLabel(rows.some((row) => row.bugs === null) ? null : rows.reduce((sum, row) => sum + (row.bugs ?? 0), 0),
        rows.reduce((sum, row) => sum + row.stories, 0));
    const table = isEfficiency ? [
      ["Sprint", ...reports.map((entry) => `${entry.quarter} · Hours / SP`)],
      ...sprintLabels.map((label) => [label, ...sprintsByPi.map((sprints) => format(sprints.get(label)?.metrics.efficiency ?? null))]),
    ] : key === "points" && groupedBars ? [
      ["Sprint", ...reports.map((entry) => `${entry.quarter} · SP / people`)],
      ...sprintLabels.map((label) => [label, ...sprintsByPi.map((sprints) => {
        const stats = sprints.get(label)?.metrics;
        return stats ? `${format(stats.pointsTotal)} / ${stats.pointsContributorCount}` : "N/A";
      })]),
    ] : key === "points" ? [
      ["Sprint", "Attributed SP", "Contributors", "Average SP / person"],
      ...report.sprints.map(({ label, metrics }) => [label, format(metrics.pointsTotal), String(metrics.pointsContributorCount), format(metrics.points)]),
    ] : isCoverage ? [
      ["Pod", "Completed", "Total", "Coverage"],
      ...coverage.map((row) => [row.pod, String(row.done), String(row.total), format(row.done / row.total)]),
    ] : key === "density" ? [
      ["Sprint", ...report.pods, "All pods"],
      ...sprintRows.map((sprint) => [
        sprint.label, ...report.pods.map((pod) => {
          const counts = sprint.bugStoryCountsByPod[pod];
          return counts ? countLabel(counts.bugs, counts.stories) : "N/A";
        }), countLabel(sprint.bugs, sprint.stories),
      ]),
      ...(sprintRows.length ? [["Total", ...report.pods.map((pod) =>
        sumCounts(sprintRows.map((sprint) => sprint.bugStoryCountsByPod[pod]))), sumCounts(sprintRows)]] : []),
    ] : null;
    if (available.length) {
      const options = {
        x: 0.55, y: 1.65, w: 8.2, h: table ? 2.95 : 4.95,
        chartColors: key === "density" ? ["000000", "146C94", "B56A29"] : ["146C94", "B56A29"],
        barDir: "col" as const, barGrouping: "clustered" as const,
        lineSize: 2.5, lineDataSymbol: "circle" as const,
        catAxisLabelFontSize: 11, valAxisLabelFontSize: 11, valAxisMinVal: 0,
        valAxisLabelFormatCode: percent ? "0%" : "0.##",
        showValAxisTitle: true, valAxisTitle: isCoverage ? "Completed (%)" : metric.unit,
        showLegend: key === "sayDo" || key === "density",
        showValue: true, dataLabelFontSize: 9,
        dataLabelFormatCode: percent ? "0.#%" : key === "uat" ? "#,##0" : "#,##0.##",
        dataLabelPosition: metric.chart === "line" ? "t" as const : "outEnd" as const,
        showCatAxisTitle: true, catAxisTitle: isCoverage ? "Pod" : "Sprint",
        catAxisTitleFontSize: 9,
        legendPos: "b" as const, displayBlanksAs: "gap" as const,
      };
      if (groupedBars) {
        const comparison = reports.map((entry, i) => ({
          name: entry.quarter,
          labels: sprintLabels,
          values: values(sprintLabels.map((label) => sprintsByPi[i].get(label)?.metrics[key] ?? null)),
        }));
        slide.addChart(deck.ChartType.bar, comparison, {
          ...options, chartColors: piColors, barDir: "col",
          showLegend: true, legendFontSize: 10,
          catAxisLabelFontSize: 10,
        });
      } else if (splitSayDo) {
        const max = Math.max(1, ...available) * 1.18;
        reports.forEach((entry, i) => {
          const x = 0.55 + i * 4.12;
          const sprintNames = entry.sprints.map((sprint) => sprint.label);
          const ratios = entry.sprints.map((sprint) => sprint.metrics.sayDo);
          const valid = ratios.filter((value): value is number => value !== null);
          slide.addText(entry.quarter, { ...regular, x, y: 1.67, w: 4, h: 0.28, fontSize: 13, bold: true });
          if (!valid.length) {
            slide.addText("N/A · No closed sprints with committed points", {
              ...regular, x, y: 3.05, w: 3.9, h: 0.6, fontSize: 13, align: "center",
            });
            return;
          }
          const average = valid.reduce((sum, value) => sum + value, 0) / valid.length;
          slide.addChart(deck.ChartType.line, [
            { name: "Sprint Say/Do", labels: sprintNames, values: values(ratios) },
            { name: "PI average", labels: sprintNames, values: sprintNames.map(() => average) },
          ], { ...options, x, y: 2, w: 4, h: 4.55, valAxisMaxVal: max,
            catAxisLabelFontSize: 9, valAxisLabelFontSize: 9, showValAxisTitle: i === 0,
            chartColors: [piColors[i], "B56A29"], legendFontSize: 9 });
        });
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
      slide.addText(`QA bugs / stories · Average sprint rate: ${format(densityAverage)} · Acceptable: 3 per 100`, {
        ...regular, x: 0.78, y: 6.57, w: 7.72, h: 0.23, fontSize: 9, color: muted,
      });
    }
    const ranked = labels.map((label, i) => ({ label, value: rawValues[i] }))
      .filter((row) => row.value !== null)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const highest = ranked[0];
    const lowest = ranked.at(-1);
    const first = labels.findIndex((_, i) => rawValues[i] !== null);
    const last = rawValues.reduce<number>((index, value, i) => value === null ? index : i, -1);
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
    } else if (splitSayDo) {
      takeaway = reports.map((entry) => {
        const ratios = entry.sprints.flatMap((sprint) => sprint.metrics.sayDo ?? []);
        const average = ratios.length ? ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length : null;
        return `PI ${entry.pi} average: ${format(average)}`;
      }).join(" · ");
      actions.sayDo = "Compare each sprint with its own PI average, then review the committed and delivered points.";
    } else if (groupedBars && highest) {
      takeaway = `${highest.label} recorded the highest value, ${format(highest.value)} ${metric.unit}.`;
      if (isEfficiency) actions.efficiency = "Check logged hours for both selected PIs before comparing hours per point.";
    } else if (isEfficiency && highest && lowest) {
      takeaway = highest.value === lowest.value
        ? `The reportable sprints recorded ${format(highest.value)} hours per point.`
        : `${lowest.label} recorded ${format(lowest.value)} hours per point and ${highest.label} recorded ${format(highest.value)}.`;
    } else if (key === "density") {
      takeaway = highest
        ? `${highest.label} had the highest overall rate at ${format(highest.value)} bugs per 100 stories.`
        : "No reportable bug rates were available.";
      if (highest) actions.density = `Use the table to review the bug counts and story volume behind ${highest.label}.`;
    }
    const sections = [
      { label: "How it’s calculated", body: isEfficiency ? "Sprint hours per SP = 1 ÷ mean of contributors’ positive attributed SP per logged hour." : metric.formula, y: 1.88, h: 1.55 },
      { label: "Report scope", body: key === "density" ? "Closed sprints only" : isCoverage
        ? pi === 3 ? "Sprint 4 · supplied QA work-item counts" : "Closed sprints · QA work-item counts unavailable"
        : [report === combined && reports.length > 1 ? "PI 4 closed sprints" : pi === 4 ? "Closed sprints" : "", report.pods.join(", ")].filter(Boolean).join(" · ") || "N/A", y: 3.83, h: 0.42 },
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
    slide.addText(`${index + 1} / ${slideCount}`, {
      ...regular, x: 11.7, y: 7.03, w: 1.08, h: 0.22, align: "right", fontSize: 10, color: muted,
    });
    slide.addNotes(`Calculation: ${sections[0].body}${key === "rejection" ? "\n" + metric.review : ""}`);
  });

  const reportSlide = (title: string, index: number) => {
    const slide = deck.addSlide();
    slide.background = { color: "FFFFFF" };
    slide.addText(scope, { x: 0.55, y: 0.4, w: 12.2, h: 0.25, fontSize: 12, bold: true, color: "185C85", margin: 0 });
    slide.addText(title, { x: 0.55, y: 0.77, w: 12.2, h: 0.58, fontSize: 27, bold: true, color: "142F4C", margin: 0, fit: "shrink" });
    slide.addText(`Jira snapshot · ${snapshot}`, { x: 0.55, y: 7.03, w: 9, h: 0.22, fontSize: 10, color: "52657A", margin: 0 });
    slide.addText(`${index} / ${slideCount}`, { x: 11.7, y: 7.03, w: 1.08, h: 0.22, align: "right", fontSize: 10, color: "52657A", margin: 0 });
    return slide;
  };
  comparisonKeys.forEach((key, index) => {
    const metric = powerPointMetrics[key];
    const slide = reportSlide(`${metric.title} · By PI and Pod`, slides.length + index + 1);
    if (key === "velocity") {
      reports.forEach((entry, row) => {
        const y = 1.48 + row * 2.64;
        slide.addText(entry.quarter, { x: 0.55, y, w: 12.1, h: 0.24, fontSize: 13, bold: true, color: "142F4C", margin: 0 });
        const series = [
          { title: "Delivered story points", values: entry.podMetrics.map((pod) => pod.velocity ?? 0) },
          { title: "Total contributors", values: entry.podMetrics.map((pod) => pod.contributorCount) },
        ];
        series.forEach(({ title, values }, column) => {
          const labels = entry.podMetrics.map((pod) => pod.pod);
          slide.addChart(deck.ChartType.bar, [{ name: title, labels, values }], {
            x: 0.55 + column * 6.18, y: y + 0.25, w: 5.97, h: reports.length === 1 ? 4.4 : 2.3,
            barDir: "col", chartColors: [piColors[row]], showValue: true, dataLabelPosition: "outEnd",
            dataLabelFontSize: 9, dataLabelFormatCode: "#,##0", valAxisMinVal: 0, valAxisLabelFormatCode: "#,##0",
            showValAxisTitle: true, valAxisTitle: title, valAxisTitleFontSize: 10,
            showCatAxisTitle: true, catAxisTitle: "Pod", catAxisTitleFontSize: 9, catAxisLabelFontSize: 9,
          });
        });
      });
      slide.addNotes("Velocity sums delivered story points. Contributors are distinct named people in each pod and PI.");
      return;
    }
    const formula = key === "sayDo" ? "Closed-sprint delivered SP ÷ committed SP × 100 across the PI."
      : key === "points" ? "Average of sprint-level SP per contributor for the pod. Table values are sprint averages."
      : metric.formula;
    const pods = combined.pods;
    const values = reports.flatMap((report) => report.podMetrics.flatMap((row) => (key === "efficiency" ? row.hoursPerStoryPoint : row[key]) ?? []));
    const max = Math.max(1, ...values) * 1.2;
    const panelWidth = 12.15 / reports.length;
    reports.forEach((report, i) => {
      const x = 0.55 + i * panelWidth;
      const byPod = new Map(report.podMetrics.map((row) => [row.pod, row]));
      slide.addText(report.quarter, { x, y: 1.52, w: panelWidth - 0.25, h: 0.25, bold: true, fontSize: 14, color: "142F4C", margin: 0 });
      const data = new Array<number>(pods.length);
      pods.forEach((pod, j) => {
        const row = byPod.get(pod);
        const value = key === "efficiency" ? row?.hoursPerStoryPoint : row?.[key];
        if (value != null) data[j] = value;
      });
      slide.addChart(deck.ChartType.bar, [{ name: metric.unit, labels: pods, values: data }],
        { x, y: 1.85, w: panelWidth - 0.2, h: key === "points" || key === "efficiency" ? 2.9 : 4.3, barDir: "col",
          chartColors: [i === 0 ? "146C94" : "537548"], valAxisMinVal: 0, valAxisMaxVal: max,
          valAxisLabelFormatCode: key === "sayDo" ? "0%" : "0.##", catAxisLabelFontSize: 9,
          showLegend: false, displayBlanksAs: "gap", showValue: true, dataLabelPosition: "outEnd",
          dataLabelFontSize: 9, dataLabelFormatCode: key === "sayDo" ? "0.#%" : "#,##0.##",
          showCatAxisTitle: true, catAxisTitle: "Pod", catAxisTitleFontSize: 9,
          showValAxisTitle: true, valAxisTitle: metric.unit, valAxisTitleFontSize: 9 });
      if (key === "points" || key === "efficiency") {
        const height = Math.min(0.2, 1.68 / (pods.length + 1));
        const header = key === "points" ? ["Pod", "Avg SP", "Avg people", "SP / person"] : ["Pod", "Hours / SP"];
        const rows = [header, ...pods.map((pod) => {
          const row = byPod.get(pod);
          const fmt = (number: number | null | undefined) => number == null ? "N/A" : String(Number(number.toFixed(2)));
          return key === "points" ? [pod, fmt(row?.pointsTotal), fmt(row?.pointsContributorCount), fmt(row?.points)]
            : [pod, fmt(row?.hoursPerStoryPoint)];
        })];
        rows.forEach((row, r) => row.forEach((cell, c) => slide.addText(cell, {
          x: x + c * (panelWidth - 0.2) / header.length, y: 4.84 + r * height, w: (panelWidth - 0.2) / header.length, h: height,
          fontSize: 9, margin: 0, align: "center", fit: "shrink", bold: r === 0,
          color: r === 0 ? "FFFFFF" : "142F4C", fill: { color: r === 0 ? "185C85" : r % 2 ? "EFF5FA" : "FFFFFF" },
        })));
      }
    });
    slide.addText(`${formula} Missing pod values are N/A.`, {
      x: 0.55, y: 6.65, w: 12.15, h: 0.2, fontSize: 10, color: "52657A", margin: 0, fit: "shrink",
    });
    slide.addNotes(formula);
  });

  const enhancements = topEnhancements(reports);
  const sla = reportSlide("Enhancement Build Efforts — SLA < 160 hrs", slideCount);
  const limit = enhancementSlaHours;
  const chartX = 2.0, chartW = 6.93, chartY = 1.89, rowH = 0.28;
  const maximum = Math.ceil(Math.max(limit, ...enhancements.map((row) => row.hours)) / limit) * limit;
  const scale = (hours: number) => chartX + hours / maximum * chartW;
  const excess = enhancements.filter((row) => row.hours >= limit);
  sla.addText("Delivered enhancements · logged hours", { x: 0.55, y: 1.5, w: 8.4, h: 0.22, fontSize: 13, bold: true, color: "142F4C", margin: 0 });
  sla.addText("At or above the SLA limit", { x: 9.52, y: 1.5, w: 3.25, h: 0.22, fontSize: 13, bold: true, color: "821D25", margin: 0 });
  if (!enhancements.length) sla.addText("No delivered enhancements in the selected PIs.", { x: 0.55, y: 2.1, w: 8, h: 0.4, fontSize: 15 });
  enhancements.forEach((row, i) => {
    const y = chartY + i * rowH;
    const color = row.hours >= limit ? "F3BCBC" : "B9DFC5";
    sla.addText(row.key, { x: 0.55, y, w: 1.35, h: 0.25, fontSize: 10, fit: "shrink", margin: 0, color: "142F4C" });
    if (row.hours > 0) sla.addShape(deck.ShapeType.rect, { x: chartX, y: y + 0.03, w: scale(row.hours) - chartX, h: 0.18, fill: { color }, line: { transparency: 100 } });
    sla.addText(String(row.hours), { x: scale(row.hours) + 0.04, y, w: 0.53, h: 0.25, fontSize: 9, margin: 0, color: "142F4C" });
  });
  if (enhancements.length) {
    const axisY = chartY + enhancements.length * rowH;
    sla.addShape(deck.ShapeType.line, { x: chartX, y: axisY, w: chartW, h: 0, line: { color: "52657A", width: 1 } });
    sla.addShape(deck.ShapeType.line, { x: scale(limit), y: chartY - 0.05, w: 0, h: axisY - chartY + 0.05, line: { color: "821D25", width: 1.3, dashType: "dash" } });
    for (const tick of new Set([0, limit, maximum])) {
      sla.addText(`${tick} hrs`, { x: scale(tick) - 0.33, y: axisY + 0.06, w: 0.66, h: 0.19, align: "center", fontSize: 9, margin: 0, color: tick === limit ? "821D25" : "52657A", bold: tick === limit });
    }
  }
  if (!excess.length) sla.addText("No displayed features reached the limit.", { x: 9.52, y: 1.94, w: 3.25, h: 0.45, fontSize: 11, margin: 0 });
  excess.forEach((row, i) => {
    sla.addText(`${row.key} · ${(row.hours / limit).toFixed(1)}×`, {
      x: 9.52, y: chartY + i * rowH, w: 3.25, h: 0.25, fontSize: 9, fit: "shrink",
      margin: 0.03, color: "821D25", fill: { color: "FCE8E8" },
    });
  });
  sla.addNotes("Effort uses logged hours from child stories and subtasks in Feature Predictability. The multiple equals logged hours divided by 160.");

  await deck.writeFile({
    fileName: `jira-sprint-performance-${scope.replace(/[^\w]+/g, "-")}-${snapshot}.pptx`,
    compression: true,
  });
  return true;
}
