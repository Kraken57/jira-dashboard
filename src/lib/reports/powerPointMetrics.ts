import { commonizeSprints, computeDashboardData, sprintLifecycle } from "@/lib/jira/metricsEngine";
import type { DashboardFilters, IssueRow, RawFeedPayload } from "@/lib/jira/types";

type Metric = {
  title: string;
  unit: string;
  chart: "bar" | "line";
  formula: string;
  review: string;
  percent?: boolean;
  target?: number;
};

export const powerPointMetrics = {
  points: { title: "Delivered Story Points — Average per Contributor", unit: "SP per contributor", chart: "bar",
    formula: "Total attributed story points ÷ contributors with attributed points.",
    review: "Each person’s points come from their share of the story’s original estimates." },
  efficiency: { title: "Average Hours Spent per Story Point", unit: "Hours per story point", chart: "bar",
    formula: "For each contributor in a pod, divide attributed story points by logged hours. Average positive rates, then invert the result to get hours per story point.",
    review: "Pods with no positive attributed points and logged effort show N/A." },
  sayDo: { title: "Say/Do Ratio — Sprint Commitment vs. Delivery", unit: "Delivered commitment", chart: "line", percent: true,
    formula: "Delivered SP ÷ committed SP × 100. Open sprints and zero commitments are N/A.",
    review: "Check whether sprint commitment changed when comparing results." },
  velocity: { title: "Team Velocity", unit: "Delivered SP", chart: "bar",
    formula: "Sum of story points credited to the sprint of completion across all pods.",
    review: "Compare with Say/Do to put delivery volume in context." },
  density: { title: "Bug-to-Story Ratio", unit: "Bugs per 100 stories", chart: "bar",
    formula: "Distinct QA bugs ÷ stories in the sprint × 100. This expresses the bug count on a common base of 100 stories.",
    review: "A higher value means more bugs relative to the number of stories." },
  coverage: { title: "Test Coverage", unit: "Test cases", chart: "bar",
    formula: "Compare sprint-linked test cases with cases whose latest execution is complete (Passed, Failed, or Blocked).",
    review: "Cases without a readable sprint link are excluded. Incomplete Zephyr data is shown as N/A." },
  uat: { title: "Defects Detected in User Acceptance Testing", unit: "UAT defects", chart: "bar",
    formula: "Count distinct bugs returned by the configured UAT Jira query, grouped by Jira sprint membership.",
    review: "A bug can appear in multiple sprints if linked to each in Jira." },
  rejection: { title: "Defect Rejection Rate", unit: "Canceled QA defects", chart: "line", percent: true,
    formula: "Distinct QA defects with status Canceled or Cancelled ÷ all distinct QA defects in the sprint × 100.",
    review: "This uses the Jira status values your team applies when development cancels a defect." },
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
  testCaseCounts: { total: number; completed: number } | null,
): Record<PowerPointMetricKey, number | null> & { coverageTotal: number | null; densityStories: number | null; densityBugs: number | null; pointsTotal: number | null; pointsContributorCount: number | null } {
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
    sayDo: closed && committed > 0 ? delivered / committed : null,
    velocity: delivered,
    density: qa && stories.length > 0 ? qa.length / stories.length * 100 : null,
    densityStories: qa ? stories.length : null,
    densityBugs: qa ? qa.length : null,
    coverage: testCaseCounts?.completed ?? null,
    coverageTotal: testCaseCounts?.total ?? null,
    uat: uat?.length ?? null,
    rejection: qa?.length
      ? qa.filter((bug) => /^cancell?ed$/i.test(bug.status.trim())).length / qa.length
      : null,
  };
}

export function buildPowerPointReport(feed: RawFeedPayload) {
  const items = feed.items.filter((item) => !/^cancel{1,2}ed$/i.test(item.status.trim()));
  const { aliases, meta, items: grouped } = commonizeSprints(items, feed.sprintMeta, allScope);
  const quarter = grouped.flatMap((item) => item.sprints.map((sprint) => sprint.split("::")[2]))
    .filter((id) => /^CY\d{2} PI\.3$/.test(id)).sort().at(-1);
  if (!quarter) return { quarter: "PI3", pods: [], podEfficiency: [], sprints: [] };

  const filters = { ...allScope, quarterId: quarter };
  const scope = computeDashboardData(feed.items, filters, feed.sprintMeta, feed.config);
  const sprints = scope.sprints.filter((sprint) => sprint.id.split("::")[2] === quarter);
  const sprintIds = new Set(sprints.map((sprint) => sprint.id));
  const pods = [...new Set(grouped.filter((item) => item.sprints.some((id) => sprintIds.has(id)))
    .map((item) => item.podKey).filter(Boolean))].sort();
  const podEfficiency = pods.map((pod) => {
    const podData = computeDashboardData(feed.items, { ...filters, podId: pod }, feed.sprintMeta, feed.config);
    const people = (podData.diagnosis.individualContribution?.people ?? [])
      .filter((person) => person.name !== "Unassigned");
    const pointsPerHour = positiveMean(people.map((person) => person.efficiency));
    return { pod, hoursPerStoryPoint: pointsPerHour === null ? null : 1 / pointsPerHour };
  });

  const groupBugs = (rows?: IssueRow[]) => {
    if (!rows) return undefined;
    const groups = new Map<string, Map<string, IssueRow>>();
    for (const bug of rows) {
      if (!/^bug$/i.test(bug.workType)) continue;
      for (const name of bug.sprint.split(", ")) {
        const id = aliases.get(name) ?? name;
        if (!sprintIds.has(id)) continue;
        const group = groups.get(id) ?? new Map<string, IssueRow>();
        group.set(bug.key, bug);
        groups.set(id, group);
      }
    }
    return groups;
  };

  const qa = groupBugs(feed.qaDefects);
  const uat = groupBugs(feed.qaUatDefects);
  const zephyr = feed.zephyr;
  const zephyrComplete = Boolean(zephyr?.available && !zephyr.message?.toLowerCase().includes("partial"));
  const issuesByKey = new Map(items.map((item) => [item.key, item]));

  return {
    quarter,
    pods,
    podEfficiency,
    sprints: sprints.map((sprint) => ({
      label: sprint.id.split("::")[0],
      dates: sprint.sub,
      metrics: sprintMetrics(
        computeDashboardData(feed.items, { ...filters, sprintId: sprint.id }, feed.sprintMeta, feed.config),
        sprintLifecycle(meta[sprint.id]) === "closed",
        qa && [...(qa.get(sprint.id)?.values() ?? [])],
        uat && [...(uat.get(sprint.id)?.values() ?? [])],
        zephyrComplete ? (() => {
          const cases = (zephyr?.cases ?? []).filter((testCase) => {
            const sprintNames = new Set(testCase.sprints);
            for (const key of testCase.linkedIssueKeys) {
              for (const name of issuesByKey.get(key)?.sprints ?? []) sprintNames.add(name);
            }
            return [...sprintNames].some((name) => (aliases.get(name) ?? name) === sprint.id);
          });
          return {
            total: cases.length,
            completed: cases.filter((testCase) => {
              const status = testCase.latestExecution?.statusCategory;
              return testCase.executionCount > 0 && status !== "pending" && status !== "in-progress";
            }).length,
          };
        })() : null,
      ),
    })),
  };
}
