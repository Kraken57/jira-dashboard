import { featureDelivery, getProjectType } from "@/lib/jira/featureDelivery";
import { commonizeSprints, computeDashboardData, sprintLifecycle } from "@/lib/jira/metricsEngine";
import type { DashboardFilters, IssueRow, RawFeedPayload } from "@/lib/jira/types";

type Metric = {
  title: string;
  unit: string;
  chart: "bar" | "line";
  formula: string;
  review: string;
  percent?: boolean;
};

export const powerPointMetrics = {
  points: { title: "Delivered Story Points — Average per Contributor", unit: "SP per contributor", chart: "bar",
    formula: "Attributed SP = (person’s subtask estimates ÷ all noncanceled subtask estimates) × completed story SP.\nSprint average = total attributed SP ÷ contributors with attributed SP.",
    review: "Each person’s points come from their share of the story’s original estimates." },
  efficiency: { title: "Average Hours Spent per Story Point", unit: "Hours per story point", chart: "bar",
    formula: "Contributor rate = attributed SP ÷ logged hours.\nPod hours per SP = 1 ÷ mean of positive contributor rates.",
    review: "Pods with no positive attributed points and logged effort show N/A." },
  sayDo: { title: "Say/Do Ratio — Sprint Commitment vs. Delivery", unit: "Delivered commitment", chart: "line", percent: true,
    formula: "Delivered SP ÷ committed SP × 100. Open sprints and zero commitments are N/A.",
    review: "Check whether sprint commitment changed when comparing results." },
  velocity: { title: "Team Velocity", unit: "Delivered SP", chart: "bar",
    formula: "Sum of story points credited to the sprint of completion across all pods.",
    review: "Compare with Say/Do to put delivery volume in context." },
  density: { title: "Bugs per 100 Stories", unit: "Bugs per 100 stories", chart: "line",
    formula: "Distinct QA bugs ÷ stories in the sprint × 100. This expresses the bug count on a common base of 100 stories.",
    review: "A higher value means more bugs relative to the number of stories." },
  coverage: { title: "Test Coverage", unit: "Test cases", chart: "bar",
    formula: "Coverage (%) = completed QA work items ÷ total QA work items × 100.",
    review: "Source: supplied Sprint 4 QA work-item counts." },
  uat: { title: "Defects Detected in User Acceptance Testing", unit: "UAT defects", chart: "bar",
    formula: "Count distinct bugs returned by the configured UAT Jira query, grouped by Jira sprint membership.",
    review: "A bug can appear in multiple sprints if linked to each in Jira." },
  rejection: { title: "Defect Rejection Rate", unit: "Canceled QA defects", chart: "line", percent: true,
    formula: "Distinct QA defects with status Canceled or Cancelled ÷ all distinct QA defects in the sprint × 100.",
    review: "Use the provided root cause analysis (RCA) to interpret why the defects were canceled." },
} satisfies Record<string, Metric>;

export type PowerPointMetricKey = keyof typeof powerPointMetrics;
export type PowerPointMetric = Metric;

const allScope: DashboardFilters = { podId: "all", quarterId: "all", sprintId: "all", sprintStatus: "all" };

function positiveMean(values: (number | null)[]) {
  const included = values.filter((value): value is number => value !== null && Number.isFinite(value) && value > 0);
  return included.length ? included.reduce((sum, value) => sum + value, 0) / included.length : null;
}

function sprintMetrics(
  data: ReturnType<typeof computeDashboardData>,
  closed: boolean,
  qa: IssueRow[] | undefined,
  uat: IssueRow[] | undefined,
): Record<PowerPointMetricKey, number | null> & { pointsTotal: number | null; pointsContributorCount: number | null } {
  const people = (data.diagnosis.individualContribution?.people ?? []).filter((person) => person.name !== "Unassigned");
  const pointsPerHour = positiveMean(people.map((person) => person.efficiency));
  const delivered = data.velocity.totalFinished;
  const committed = data.delivery.committed[0] ?? 0;
  const stories = data.issueList.filter((issue) => /^story$/i.test(issue.workType));
  const contributingPeople = people.filter((person) => person.attributedStoryPoints > 0);
  const totalAttributedPoints = contributingPeople.reduce((sum, person) => sum + person.attributedStoryPoints, 0);
  return {
    points: contributingPeople.length ? totalAttributedPoints / contributingPeople.length : null,
    pointsTotal: totalAttributedPoints,
    pointsContributorCount: contributingPeople.length,
    efficiency: pointsPerHour === null ? null : 1 / pointsPerHour,
    sayDo: closed && committed > 0 ? (data.delivery.done[0] ?? 0) / committed : null,
    velocity: delivered,
    density: qa && stories.length > 0 ? qa.length / stories.length * 100 : null,
    coverage: null,
    uat: uat?.length ?? null,
    rejection: qa?.length
      ? qa.filter((bug) => /^cancell?ed$/i.test(bug.status.trim())).length / qa.length
      : null,
  };
}

export type PowerPointPi = 3 | 4;
export const enhancementSlaHours = 160;

export function reportFilters(quarter: string, pi: PowerPointPi): DashboardFilters {
  return { ...allScope, quarterId: quarter, sprintStatus: pi === 4 ? "closed" : "all" };
}

export function buildPowerPointReport(feed: RawFeedPayload, pi: PowerPointPi = 3) {
  const items = feed.items.filter((item) => !/^cancel{1,2}ed$/i.test(item.status.trim()));
  const allSprints = commonizeSprints(items, feed.sprintMeta, allScope);
  const quarter = allSprints.items.flatMap((item) => item.sprints.map((sprint) => sprint.split("::")[2]))
    .filter((id) => /^CY\d{2} PI\.[34]$/.test(id) && id.endsWith(`.${pi}`)).sort().at(-1);
  if (!quarter) return { quarter: `PI${pi}`, pods: [], podMetrics: [], podEfficiency: [], sprints: [], enhancements: [] };

  const filters = reportFilters(quarter, pi);
  const { aliases, meta, items: grouped } = commonizeSprints(items, feed.sprintMeta, filters);
  const scope = computeDashboardData(feed.items, filters, feed.sprintMeta, feed.config);
  const sprints = scope.sprints.filter((sprint) => sprint.id.split("::")[2] === quarter);
  const sprintIds = new Set(sprints.map((sprint) => sprint.id));
  const pods = [...new Set(grouped.filter((item) => item.sprints.some((id) => sprintIds.has(id)))
    .map((item) => item.podKey).filter(Boolean))].sort();
  const podMetrics = pods.map((pod) => {
    const podData = computeDashboardData(feed.items, { ...filters, podId: pod }, feed.sprintMeta, feed.config);
    const people = (podData.diagnosis.individualContribution?.people ?? [])
      .filter((person) => person.name !== "Unassigned");
    const pointsPerHour = positiveMean(people.map((person) => person.efficiency));
    const eligible = people.filter((person) => (person.efficiency ?? 0) > 0);
    const podSprints = sprints.flatMap((sprint) => {
      const hasWork = grouped.some((item) => item.podKey === pod && item.sprints.includes(sprint.id));
      if (!hasWork) return [];
      const data = computeDashboardData(feed.items,
        { ...filters, podId: pod, sprintId: sprint.id }, feed.sprintMeta, feed.config);
      return [{ data, closed: sprintLifecycle(meta[sprint.id]) === "closed",
        metrics: sprintMetrics(data, false, undefined, undefined) }];
    });
    const closed = podSprints.filter((entry) => entry.closed).reduce((totals, { data }) => ({
      committed: totals.committed + (data.delivery.committed[0] ?? 0),
      delivered: totals.delivered + (data.delivery.done[0] ?? 0),
    }), { committed: 0, delivered: 0 });
    const metrics = sprintMetrics(podData, false, undefined, undefined);
    const throughputSprints = podSprints.filter(({ metrics }) => metrics.points !== null);
    const average = (field: "points" | "pointsTotal" | "pointsContributorCount") =>
      throughputSprints.length ? throughputSprints.reduce((sum, entry) =>
        sum + (entry.metrics[field] ?? 0), 0) / throughputSprints.length : null;
    return { pod, ...metrics, ...closed,
      points: average("points"),
      pointsTotal: average("pointsTotal"),
      pointsContributorCount: average("pointsContributorCount"),
      contributorCount: new Set(people.map((person) => person.name)).size,
      sayDo: closed.committed > 0 ? closed.delivered / closed.committed : null,
      loggedHours: eligible.reduce((sum, person) => sum + person.loggedEffortHours, 0),
      efficiencyPoints: eligible.reduce((sum, person) => sum + person.attributedStoryPoints, 0),
      hoursPerStoryPoint: pointsPerHour === null ? null : 1 / pointsPerHour };
  });

  const groupBugs = (rows?: IssueRow[]) => {
    if (!rows) return undefined;
    const groups = new Map<string, Map<string, IssueRow>>();
    for (const bug of rows) {
      if (!/^(bug|defect)$/i.test(bug.workType)) continue;
      for (const name of bug.sprint.split(", ")) {
        if (pi === 4 && sprintLifecycle(feed.sprintMeta[name]) !== "closed") continue;
        const id = aliases.get(name) ?? name;
        if (!sprintIds.has(id)) continue;
        const group = groups.get(id) ?? new Map<string, IssueRow>();
        group.set(bug.key, bug);
        groups.set(id, group);
      }
    }
    return groups;
  };

  const uatKeys = new Set(feed.qaUatDefects?.map((bug) => bug.key));
  const qa = groupBugs(feed.qaDefects?.filter((bug) => !uatKeys.has(bug.key)));
  const uat = groupBugs(feed.qaUatDefects);
  return {
    quarter,
    pods,
    podMetrics,
    podEfficiency: podMetrics,
    enhancements: (scope.podFeatureList ?? []).flatMap((row) => {
      const feature = items.find((item) => item.key === row.key);
      if (!feature || getProjectType(row.fixVersions?.length ? row.fixVersions : feature.fixVersions) !== "ENH") return [];
      const delivery = featureDelivery(feature, feed.items, feed.config.doneStatuses);
      return delivery.status === "Delivered" ? [{ key: row.key, summary: row.summary, hours: delivery.hours }] : [];
    }),
    sprints: sprints.map((sprint) => {
      const data = computeDashboardData(feed.items, { ...filters, sprintId: sprint.id }, feed.sprintMeta, feed.config);
      const bugs = qa && [...(qa.get(sprint.id)?.values() ?? [])];
      const stories = data.issueList.filter((issue) => /^story$/i.test(issue.workType));
      return {
        label: sprint.id.split("::")[0],
        closed: sprintLifecycle(meta[sprint.id]) === "closed",
        bugs: bugs?.length ?? null,
        stories: stories.length,
        committed: data.delivery.committed[0] ?? 0,
        delivered: data.delivery.done[0] ?? 0,
        dates: sprint.sub,
        bugStoryCountsByPod: Object.fromEntries(pods.map((pod) => {
          const count = stories.filter((story) => story.podKey === pod).length;
          return [pod, { stories: count, bugs: bugs?.filter((bug) => bug.podKey === pod).length ?? null }];
        })),
        metrics: sprintMetrics(data, sprintLifecycle(meta[sprint.id]) === "closed", bugs,
          uat && [...(uat.get(sprint.id)?.values() ?? [])]),
      };
    }),
  };
}


export function topEnhancements(reports: ReturnType<typeof buildPowerPointReport>[]) {
  const features = new Map<string, ReturnType<typeof buildPowerPointReport>["enhancements"][number] & { quarters: string[] }>();
  for (const report of reports) {
    for (const feature of report.enhancements) {
      const previous = features.get(feature.key);
      if (previous) previous.quarters.push(report.quarter);
      else features.set(feature.key, { ...feature, quarters: [report.quarter] });
    }
  }
  return [...features.values()].sort((a, b) => b.hours - a.hours || a.key.localeCompare(b.key)).slice(0, 16);
}
