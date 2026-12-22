"use client";

import { useEffect, useMemo, useState } from "react";
import {
  IssueRow,
  QaCapacityData,
  JiraWorkItem,
  ZephyrData,
  SprintMeta,
} from "@/lib/jira/types";
import { IssuesModal } from "@/components/IssuesModal";
import { Select, TabFilters, type FilterState } from "@/components/TabFilters";
import { DetailModal } from "@/components/DetailModal";
import { JiraWorkLink } from "@/components/JiraWorkLink";

import { commonizeSprints, sprintFilterLabel, sprintLifecycle } from "@/lib/jira/metricsEngine";

const QA_FILTER_DEFAULTS: FilterState = {
  pod: ["all"], quarter: ["all"], sprint: ["all"], sprintStatus: "all",
  developer: ["all"], status: "all",
};
const EMPTY_SPRINT_META: Record<string, SprintMeta> = {};
const EMPTY_ITEMS: JiraWorkItem[] = [];

type AdjustmentField = "leave" | "snow";
type CapacityAdjustment = { sprint: string; member: string; field: AdjustmentField; days: number };
type CapacityAdjustments = Record<string, Partial<Record<AdjustmentField, number>>>;

const adjustmentKey = (sprint: string, member: string) => JSON.stringify([sprint, member]);

function readLocalCapacityAdjustments(storageKey: string): CapacityAdjustments {
  const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}");
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    throw new Error("Invalid local QA capacity storage.");
  }
  const saved: CapacityAdjustments = {};
  for (const [key, entry] of Object.entries(stored)) {
    if (!entry || typeof entry !== "object") continue;
    for (const field of ["leave", "snow"] as const) {
      const value: unknown = entry[field];
      if (typeof value !== "number" && typeof value !== "string") continue;
      const days = Number(value);
      if (Number.isFinite(days) && days >= 0) (saved[key] ??= {})[field] = days;
    }
  }
  return saved;
}

interface QualityTabProps {
  sprintMeta?: Record<string, SprintMeta>;
  qaCapacity?: QaCapacityData;
  subtaskDoneStatuses?: string[];
  zephyr?: ZephyrData;
  zephyrLoading?: boolean;
  issues?: IssueRow[];
  qualityItems?: JiraWorkItem[];
  doneStatuses?: string[];
  qaDefects?: IssueRow[];
  qaUatDefects?: IssueRow[];
  qaLeakageDefects?: IssueRow[];
  fetchedAt?: number;
  jiraDomain?: string;
}

export function QualityTab({ qaCapacity, subtaskDoneStatuses = [], zephyr, zephyrLoading = false, issues = [], qualityItems = EMPTY_ITEMS, sprintMeta = EMPTY_SPRINT_META, doneStatuses, qaDefects = [], qaUatDefects, qaLeakageDefects, fetchedAt, jiraDomain }: QualityTabProps) {
  const [modal, setModal] = useState<{
    title: string;
    subtitle: string;
    issues: IssueRow[];
    showSprintRemark: boolean;
  } | null>(null);
  const [zephyrModal, setZephyrModal] = useState<{ title: string; subtitle: string; cases: NonNullable<ZephyrData["cases"]> } | null>(null);
  const [zephyrModalSearch, setZephyrModalSearch] = useState("");
  const [entqaSprintModal, setEntqaSprintModal] = useState<{
    folder: string;
    groups: Array<{
      sprint: string;
      cases: NonNullable<ZephyrData["cases"]>;
      automated: number;
      pending: number;
      other: number;
      executed: number;
    }>;
  } | null>(null);
  const [memberPodModal, setMemberPodModal] = useState<{
    person: string;
    pod: string;
    cases: NonNullable<ZephyrData["cases"]>;
  } | null>(null);
  const [expandedZephyrPod, setExpandedZephyrPod] = useState<string | null>(null);
  // QA tab owns its filters: an in-tab pod filter independent from the shared
  // pod/quarter/sprint bar (which is hidden on this tab).
  const [capacityFilters, setCapacityFilters] = useState(QA_FILTER_DEFAULTS);
  const [capacityOpenedAt] = useState(Date.now);
  const [capacityAdjustments, setCapacityAdjustments] = useState<CapacityAdjustments | null>(null);
  const [adjustmentEditor, setAdjustmentEditor] = useState<string | null>(null);
  const [capacityLoadStatus, setCapacityLoadStatus] = useState<"loading" | "error" | "ready">("loading");
  const [capacitySaveError, setCapacitySaveError] = useState<string>();
  // Reuse the original localhost key so existing test entries still load.
  const localCapacityKey = `qa-capacity-days-v1:${jiraDomain || "local"}`;
  useEffect(() => {
    let active = true;

    async function loadAdjustments(): Promise<CapacityAdjustments> {
      if (window.self === window.top) return readLocalCapacityAdjustments(localCapacityKey);
      const { invoke } = await import("@forge/bridge");
      const response = await invoke<CapacityAdjustment[]>("getQaCapacityAdjustments");
      const entries = Array.isArray(response) ? response : response?.body;
      if (!Array.isArray(entries)) throw new Error("Invalid QA capacity storage response.");
      const saved: CapacityAdjustments = {};
      for (const { sprint, member, field, days } of entries) {
        (saved[adjustmentKey(sprint, member)] ??= {})[field] = days;
      }
      return saved;
    }

    void loadAdjustments().then((saved) => {
      if (!active) return;
      setCapacityAdjustments(saved);
      setCapacityLoadStatus("ready");
    }).catch((error) => {
      if (!active) return;
      console.error("Could not load QA capacity adjustments", error);
      setCapacityLoadStatus("error");
    });

    return () => { active = false; };
  }, [localCapacityKey]);
  const [defectFilters, setDefectFilters] = useState<Omit<FilterState, "sprintStatus"> & { sprintStatus: FilterState["sprintStatus"] | "unknown" }>(QA_FILTER_DEFAULTS);
  const [defectReporterSearch, setDefectReporterSearch] = useState("");
  const [selectedZephyrMember, setSelectedZephyrMember] = useState<string | null>(null);
  const [zephyrScope, setZephyrScope] = useState("all");
  const [zephyrQuarter, setZephyrQuarter] = useState("all");
  const [zephyrSprintStatus, setZephyrSprintStatus] = useState<FilterState["sprintStatus"]>("all");
  const [zephyrSprint, setZephyrSprint] = useState("all");
  const [zephyrExecutionStatus, setZephyrExecutionStatus] = useState("all");

  type DefectPodFields = Pick<IssueRow, "podName" | "podKey" | "projectName" | "projectKey">;
  const defectPodKey = (issue: DefectPodFields) => issue.podName || issue.podKey || issue.projectName || issue.projectKey || "UNKNOWN";
  const defectPods = Array.from(
    new Map([...qualityItems, ...qaDefects].map((issue) => {
      const key = defectPodKey(issue);
      return [key, { key, name: issue.podName || issue.projectName || issue.podKey || issue.projectKey || key }] as const;
    })).values()
  ).sort((a, b) => a.name.localeCompare(b.name));
  const { aliases, meta: commonSprintMeta } = useMemo(() => commonizeSprints(qualityItems, sprintMeta, {
    podId: "all", quarterId: "all", sprintId: "all",
  }), [qualityItems, sprintMeta]);
  const includes = (selected: string[], value: string) => selected.includes("all") || selected.includes(value);
  const sprintNames = (issue: IssueRow) => issue.sprint === "Backlog" ? [] : issue.sprint.split(", ");
  const sprintGroup = (name: string) => aliases.get(name) ?? name;
  const quarterOf = (name: string) => (aliases.get(name) ?? name).split("::")[2] ?? "";
  const matchesLifecycle = (name: string) => defectFilters.sprintStatus === "all" ||
    sprintLifecycle(sprintMeta[name]) === defectFilters.sprintStatus;
  const matchesPod = (issue: DefectPodFields) => includes(defectFilters.pod, defectPodKey(issue));
  const inDefectScope = (names: string[]) => {
    if (defectFilters.quarter.includes("all") && defectFilters.sprint.includes("all") && defectFilters.sprintStatus === "all") return true;
    return names.some((name) => matchesLifecycle(name) && includes(defectFilters.quarter, quarterOf(name)) &&
      includes(defectFilters.sprint, sprintGroup(name)));
  };
  const podSprintNames = [...new Set([...qualityItems.filter(matchesPod).flatMap((item) => item.sprints), ...qaDefects.filter(matchesPod).flatMap(sprintNames)])];
  const defectQuarters = [...new Set(podSprintNames.map(quarterOf).filter((quarter) => quarter && quarter.toLowerCase() !== "all"))].sort().reverse();
  const defectSprints = [...new Set(podSprintNames.filter((name) => matchesLifecycle(name) &&
    includes(defectFilters.quarter, quarterOf(name))).map(sprintGroup))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const allReporterNames = Array.from(new Set(qaDefects.map((issue) => issue.reporter || "Unassigned")))
    .sort((a, b) => a.localeCompare(b));
  const piWindowsByPod = new Map<string, Map<string, { start: number; end: number }>>();
  const addPiWindows = (item: DefectPodFields, names: string[]) => {
    const pod = item.podKey || defectPodKey(item);
    for (const name of names) {
      const quarter = quarterOf(name);
      if (!defectQuarters.includes(quarter)) continue;
      const meta = sprintMeta[name];
      const start = Date.parse(meta?.startDate ?? "");
      const end = Date.parse(meta?.endDate ?? "");
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) continue;
      const windows = piWindowsByPod.get(pod) ?? new Map();
      const existing = windows.get(quarter);
      windows.set(quarter, existing
        ? { start: Math.min(existing.start, start), end: Math.max(existing.end, end) }
        : { start, end });
      piWindowsByPod.set(pod, windows);
    }
  };
  qualityItems.filter(matchesPod).forEach((item) => addPiWindows(item, item.sprints));
  qaDefects.filter(matchesPod).forEach((issue) => addPiWindows(issue, sprintNames(issue)));
  const matchesDefectPeriod = (issue: IssueRow) => {
    const names = sprintNames(issue);
    const namesInPi = names.filter((name) => includes(defectFilters.quarter, quarterOf(name)));
    if (defectFilters.sprintStatus === "unknown" &&
        namesInPi.some((name) => sprintLifecycle(sprintMeta[name]) !== "unknown")) return false;
    if (inDefectScope(names)) return true;
    if (!defectFilters.sprint.includes("all") ||
        (defectFilters.sprintStatus !== "all" && defectFilters.sprintStatus !== "unknown")) return false;
    if (defectFilters.quarter.includes("all")) return defectFilters.sprintStatus === "unknown";
    if (names.some((name) => {
      const quarter = quarterOf(name);
      return quarter && quarter.toLowerCase() !== "all";
    })) return false;
    if (defectFilters.sprintStatus === "unknown" &&
        names.some((name) => sprintLifecycle(sprintMeta[name]) !== "unknown")) return false;

    const created = Date.parse(issue.createdDate);
    const windows = piWindowsByPod.get(issue.podKey || defectPodKey(issue));
    const matchingPis = [...(windows ?? [])].filter(([, window]) =>
      created >= window.start && created < window.end);
    return matchingPis.length === 1 && defectFilters.quarter.includes(matchingPis[0][0]);
  };
  const scopeAdditionalDefects = (rows?: IssueRow[]) => rows?.filter((issue) =>
    matchesPod(issue) && matchesDefectPeriod(issue) &&
    (!defectReporterSearch.trim() || (issue.reporter || "Unassigned").toLowerCase().includes(defectReporterSearch.trim().toLowerCase()))
  );
  const uniqueIssues = (rows: IssueRow[]) => Array.from(new Map(rows.map((issue) => [issue.key, issue] as const)).values());
  const uatDefectKeys = new Set(qaUatDefects?.map((issue) => issue.key));
  const defectRows = uniqueIssues((scopeAdditionalDefects(qaDefects) ?? [])
    .filter((issue) => /^(bug|defect)$/i.test(issue.workType) && !uatDefectKeys.has(issue.key)));
  const qaRoster = qaCapacity?.members ?? [];
  const normalizePerson = (name: string) => name.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const reporterByAlias = new Map<string, string>();
  for (const member of qaRoster) {
    for (const alias of [member.name, ...(member.aliasNames ?? [])]) {
      const name = normalizePerson(alias);
      if (name && !reporterByAlias.has(name)) reporterByAlias.set(name, member.name);
    }
  }
  const reporterIssues = new Map<string, IssueRow[]>();
  for (const issue of defectRows) {
    const reporter = reporterByAlias.get(normalizePerson(issue.reporter ?? ""));
    if (!reporter) continue;
    const rows = reporterIssues.get(reporter) ?? [];
    rows.push(issue);
    reporterIssues.set(reporter, rows);
  }
  const reporterNames = [...reporterIssues.keys()].sort((a, b) => a.localeCompare(b));
  const rosterDefectRows = [...reporterIssues.values()].flat();
  const defectColumns = defectPods.filter((pod) => includes(defectFilters.pod, pod.key));
  const uatDefectRows = scopeAdditionalDefects(qaUatDefects);
  const leakageDefectRows = scopeAdditionalDefects(qaLeakageDefects);
  const isCompletedDefect = (issue: IssueRow) => issue.isDone || /^(done|accepted|released|closed|resolved|completed)$/i.test(issue.status);
  const isCancelledDefect = (issue: IssueRow) => /^(?:cancell?ed|rejected|won't do|wont do)$/i.test(issue.status);
  const defectAnalysisRows = defectRows;
  const cancelledDefectRows = defectAnalysisRows.filter(isCancelledDefect);
  const completedDefectRows = defectAnalysisRows.filter((issue) => isCompletedDefect(issue) && !isCancelledDefect(issue));
  const openDefectRows = defectAnalysisRows.filter((issue) => !isCompletedDefect(issue) && !isCancelledDefect(issue));
  const qaDefectCount = defectAnalysisRows.length;
  const scopedUatRows = uniqueIssues(uatDefectRows ?? []).filter((issue) => /^(bug|defect)$/i.test(issue.workType));
  const scopedLeakageRows = uniqueIssues(leakageDefectRows ?? []).filter((issue) =>
    /^(bug|defect)$/i.test(issue.workType) && !uatDefectKeys.has(issue.key));
  const defectKeys = new Set(defectAnalysisRows.map((issue) => issue.key));
  const matchedLeakageRows = scopedLeakageRows.filter((issue) => defectKeys.has(issue.key));
  const leakedDefectCount = matchedLeakageRows.length;
  const defectLeakageRate = qaDefectCount ? Math.round((leakedDefectCount / qaDefectCount) * 1000) / 10 : 0;
  const isStory = (issue: { workType: string }) => /^story$/i.test(issue.workType.trim());
  const storyDoneStatuses = doneStatuses ?? ["Done", "Accepted", "Released", "Closed", "Resolved"];
  const completedStories = qualityItems !== EMPTY_ITEMS
    ? qualityItems.filter((issue) => isStory(issue) && storyDoneStatuses.includes(issue.status) &&
        matchesPod(issue) && inDefectScope(issue.sprints))
    : issues.filter((issue) => isStory(issue) && issue.isDone &&
        matchesPod(issue) && inDefectScope(sprintNames(issue)));
  const completedStoryCount = new Set(completedStories.map((issue) => issue.key)).size;
  const defectDensity = completedStoryCount
    ? Number(((qaDefectCount / completedStoryCount) * 100).toFixed(1))
    : null;
  const additionalPriorities = Array.from(new Set(defectAnalysisRows.map((issue) => issue.priority || "Unspecified")))
    .filter((priority) => !["high", "medium", "low"].includes(priority.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  const defectPriorities = ["High", "Medium", "Low", ...additionalPriorities]
    .map((priority) => ({
      priority,
      count: defectAnalysisRows.filter((issue) => (issue.priority || "Unspecified").toLowerCase() === priority.toLowerCase()).length,
      color: /highest|high/i.test(priority) ? "#c03a2b" : /medium/i.test(priority) ? "#f2a900" : /low/i.test(priority) ? "#0052cc" : "#6b778c",
    }));
  const resolutionDenominator = qaDefectCount - cancelledDefectRows.length;
  const defectResolutionRate = resolutionDenominator
    ? Math.round((completedDefectRows.length / resolutionDenominator) * 100)
    : null;
  const open = (title: string, subtitle: string, list: IssueRow[], showSprintRemark = true) =>
    setModal({ title, subtitle, issues: list, showSprintRemark });

  const resolutionScopeRows = defectAnalysisRows.filter((issue) => !isCancelledDefect(issue));
  const defectMetricCards = [
    { title: "Total Defects", value: qaDefectCount, note: "QA bugs excluding UAT", subtitle: `${qaDefectCount} distinct QA bugs in the selected scope, excluding UAT defects`, rows: defectAnalysisRows, tone: "indigo" },
    { title: "Open Defects", value: openDefectRows.length, note: "Unresolved; includes reopened", subtitle: `${openDefectRows.length} bugs are not completed or canceled`, rows: openDefectRows, tone: "amber" },
    { title: "Closed Defects", value: completedDefectRows.length, note: "Completed, accepted, or resolved", subtitle: `${completedDefectRows.length} bugs have a completed Jira status`, rows: completedDefectRows, tone: "emerald" },
    { title: "Canceled Defects", value: cancelledDefectRows.length, note: "Canceled or rejected statuses", subtitle: `${cancelledDefectRows.length} bugs are canceled or rejected and excluded from the resolution-rate denominator`, rows: cancelledDefectRows, tone: "rose" },
    { title: "Defect Density", value: defectDensity === null ? "N/A" : defectDensity, note: "QA bugs per 100 completed stories", subtitle: defectDensity === null ? "Density is unavailable because no completed stories are in scope" : `${qaDefectCount} distinct QA bugs ÷ ${completedStoryCount} completed stories × 100`, rows: defectAnalysisRows, tone: "blue" },
    { title: "UAT Defects", value: qaUatDefects === undefined ? "N/A" : scopedUatRows.length, note: qaUatDefects === undefined ? "UAT data unavailable" : "Distinct bugs from the UAT Jira query", subtitle: qaUatDefects === undefined ? "UAT defect results are unavailable for this feed" : `${scopedUatRows.length} distinct UAT defects in the selected scope`, rows: scopedUatRows, tone: "sky" },
    { title: "Defect Leakage", value: qaLeakageDefects === undefined ? "N/A" : qaDefectCount ? `${defectLeakageRate}%` : "N/A", note: qaLeakageDefects === undefined ? "Configure the leakage Jira query" : `${leakedDefectCount} matched · ${scopedLeakageRows.length} query results`, subtitle: qaLeakageDefects === undefined ? "Configure JIRA_QA_LEAKAGE_DEFECT_JQL to enable this analysis" : `The leakage query returned ${scopedLeakageRows.length} distinct issues; ${leakedDefectCount} also match the main QA defect query. The rate is ${leakedDefectCount} ÷ ${qaDefectCount} QA defects.`, rows: scopedLeakageRows, tone: "violet" },
    { title: "Defect Resolution Rate", value: defectResolutionRate === null ? "N/A" : `${defectResolutionRate}%`, note: "Closed ÷ non-canceled defects", subtitle: defectResolutionRate === null ? "Resolution rate is unavailable because there are no non-canceled defects in scope" : `${completedDefectRows.length} closed ÷ ${resolutionDenominator} non-canceled defects × 100; canceled defects are excluded`, rows: resolutionScopeRows, tone: "teal" },
  ];

  const toneClasses: Record<string, string> = {
    indigo: "border-indigo-100 text-indigo-700 hover:border-indigo-300",
    amber: "border-amber-100 text-amber-700 hover:border-amber-300",
    emerald: "border-emerald-100 text-emerald-700 hover:border-emerald-300",
    rose: "border-rose-100 text-rose-700 hover:border-rose-300",
    orange: "border-orange-100 text-orange-700 hover:border-orange-300",
    blue: "border-blue-100 text-blue-700 hover:border-blue-300",
    sky: "border-sky-100 text-sky-700 hover:border-sky-300",
    violet: "border-violet-100 text-violet-700 hover:border-violet-300",
    teal: "border-teal-100 text-teal-700 hover:border-teal-300",
  };

  const zephyrCases = zephyr?.cases ?? [];
  const openZephyrModal = (title: string, subtitle: string, cases: NonNullable<ZephyrData["cases"]>) => {
    setZephyrModalSearch("");
    setZephyrModal({ title, subtitle, cases });
  };
  const zephyrModalCases = (zephyrModal?.cases ?? []).filter((testCase) => {
    const query = zephyrModalSearch.trim().toLowerCase();
    if (!query) return true;
    return [
      testCase.key, testCase.name, testCase.projectKey, testCase.projectName,
      testCase.ownerName, testCase.status, testCase.priority, testCase.folder,
      ...testCase.podNames, ...(testCase.sprints ?? []), ...testCase.linkedIssueKeys,
      ...testCase.labels,
      ...testCase.executions.flatMap((execution) => [execution.status, execution.assignedTo, execution.executedBy, execution.cycle]),
    ].some((value) => String(value || "").toLowerCase().includes(query));
  });
  const zephyrProjects = Array.from(new Map(zephyrCases.map((testCase) => [testCase.projectKey, { key: testCase.projectKey, name: testCase.projectName }])).values()).sort((a, b) => a.name.localeCompare(b.name));
  const zephyrPodOptions = Array.from(new Set(zephyrCases.flatMap((testCase) => testCase.podNames))).sort((a, b) => a.localeCompare(b));
  const zephyrScopeOptions = (() => {
    const options = new Map<string, { value: string; label: string; podNames: string[]; projectKeys: string[] }>();
    for (const pod of zephyrPodOptions) {
      const normalized = pod.trim().toLowerCase();
      options.set(`name:${normalized}`, { value: `scope:${normalized}`, label: pod, podNames: [pod], projectKeys: [] });
    }
    for (const project of zephyrProjects) {
      const normalizedName = project.name.trim().toLowerCase();
      const existing = options.get(`name:${normalizedName}`);
      if (existing) {
        existing.projectKeys.push(project.key);
        existing.label = `${project.name} (${existing.projectKeys.join(", ")})`;
      } else {
        options.set(`project:${project.key.toLowerCase()}`, {
          value: `scope:project:${project.key.toLowerCase()}`,
          label: `${project.name} (${project.key})`,
          podNames: [],
          projectKeys: [project.key],
        });
      }
    }
    return Array.from(options.values()).sort((a, b) => a.label.localeCompare(b.label));
  })();
  const selectedZephyrScope = zephyrScopeOptions.find((option) => option.value === zephyrScope);
  const zephyrSprintMeta = useMemo(() => {
    const merged = { ...sprintMeta };
    for (const [name, metadata] of Object.entries(zephyr?.sprintMeta ?? {})) {
      const existing = merged[name];
      merged[name] = {
        ...existing, ...metadata,
        state: metadata.state ?? existing?.state,
        startDate: metadata.startDate ?? existing?.startDate,
        endDate: metadata.endDate ?? existing?.endDate,
      };
    }
    return merged;
  }, [sprintMeta, zephyr?.sprintMeta]);
  const { aliases: zephyrAliases } = useMemo(() => commonizeSprints(qualityItems, zephyrSprintMeta, {
    podId: "all", quarterId: "all", sprintId: "all",
  }), [qualityItems, zephyrSprintMeta]);
  const zephyrSprintGroup = (name: string) => zephyrAliases.get(name) ?? name;
  const quarterFromZephyrSprint = (sprint: string) => {
    const canonicalQuarter = zephyrSprintGroup(sprint).split("::")[2];
    if (canonicalQuarter) return canonicalQuarter;
    const pi = sprint.match(/CY(\d{2})\s*PI\.?\s*(\d)/i);
    if (pi) return `CY${pi[1]} PI.${Number(pi[2])}`;
    const yearQuarter = sprint.match(/(\d{4})\s*-?\s*Q\s*([1-4])/i);
    if (yearQuarter) return `CY${yearQuarter[1].slice(-2)} PI.${Number(yearQuarter[2])}`;
    return "Other / unclassified";
  };
  const scopeCasesForZephyrFilters = zephyrCases.filter((testCase) => {
    if (zephyrScope === "all") return true;
    return Boolean(selectedZephyrScope && (
      selectedZephyrScope.podNames.some((pod) => testCase.podNames.includes(pod)) ||
      selectedZephyrScope.projectKeys.some((key) => testCase.projectKey.toLowerCase() === key.toLowerCase())
    ));
  });
  const zephyrSourceSprints = [...new Set([
    ...qualityItems.filter((item) => zephyrScope === "all" || Boolean(selectedZephyrScope && (
      selectedZephyrScope.podNames.includes(item.podName) ||
      selectedZephyrScope.projectKeys.includes(item.projectKey ?? "")
    ))).flatMap((item) => item.sprints),
    ...scopeCasesForZephyrFilters.flatMap((testCase) => testCase.sprints),
  ])];
  const quarterOptions = [...new Set(zephyrSourceSprints.map(quarterFromZephyrSprint))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const matchesZephyrLifecycle = (name: string) => zephyrSprintStatus === "all" ||
    sprintLifecycle(zephyrSprintMeta[name]) === zephyrSprintStatus;
  const zephyrSprintOptions = [...new Set(zephyrSourceSprints
    .filter((name) => matchesZephyrLifecycle(name) &&
      (zephyrQuarter === "all" || quarterFromZephyrSprint(name) === zephyrQuarter))
    .map(zephyrSprintGroup))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  // Cards, filters, pod/sprint summaries, and their popups all use the same
  // latest execution outcome. A case with no execution is counted as pending.
  const latestExecutionCategory = (testCase: (typeof zephyrCases)[number]) =>
    testCase.latestExecution?.statusCategory ?? "pending";
  const scopedZephyrCases = scopeCasesForZephyrFilters.flatMap((testCase) => {
    const linked = testCase.sprints.filter((name) =>
      matchesZephyrLifecycle(name) &&
      (zephyrQuarter === "all" || quarterFromZephyrSprint(name) === zephyrQuarter) &&
      (zephyrSprint === "all" || zephyrSprintGroup(name) === zephyrSprint));
    if (zephyrSprint === "__no_sprint__") {
      return !testCase.sprints.length && zephyrQuarter === "all" && zephyrSprintStatus === "all" &&
        (zephyrExecutionStatus === "all" || latestExecutionCategory(testCase) === zephyrExecutionStatus) ? [testCase] : [];
    }
    const filtered = zephyrQuarter !== "all" || zephyrSprint !== "all" || zephyrSprintStatus !== "all";
    if (filtered && !linked.length) return [];
    const executions = filtered ? (testCase.executions ?? []).filter((run) => {
      const timestamp = Date.parse(run.executedOn ?? "");
      return linked.some((name) => {
        const meta = zephyrSprintMeta[name];
        return timestamp >= Date.parse(meta?.startDate ?? "") && timestamp < Date.parse(meta?.endDate ?? "");
      });
    }) : testCase.executions;
    const scopedCase = filtered ? {
      ...testCase, sprints: linked, executions, executionCount: executions.length,
      latestExecution: executions[0],
    } : testCase;
    return zephyrExecutionStatus === "all" || latestExecutionCategory(scopedCase) === zephyrExecutionStatus ? [scopedCase] : [];
  });
  const zephyrPeopleOptions = [...qaRoster].sort((a, b) => a.name.localeCompare(b.name));
  const activeZephyrMember = qaRoster.find((member) => member.name === selectedZephyrMember) ?? null;
  const activeMemberAliases = activeZephyrMember
    ? new Set([activeZephyrMember.name, ...(activeZephyrMember.aliasNames ?? [])].map(normalizePerson))
    : new Set<string>();
  const activeMemberCases = activeZephyrMember ? scopedZephyrCases.filter((testCase) =>
    activeMemberAliases.has(normalizePerson(testCase.ownerName)) || testCase.executions.some((execution) =>
      activeMemberAliases.has(normalizePerson(execution.assignedTo)) || activeMemberAliases.has(normalizePerson(execution.executedBy))
    )
  ) : [];
  const activeMemberCounts = activeMemberCases.reduce((counts, testCase) => {
    const category = latestExecutionCategory(testCase);
    counts[category] = (counts[category] ?? 0) + 1;
    return counts;
  }, {} as Record<string, number>);
  const activeMemberCompletedCount = (activeMemberCounts.passed ?? 0) + (activeMemberCounts.failed ?? 0) + (activeMemberCounts.blocked ?? 0);
  const activeMemberPodGroups = Array.from(new Set(activeMemberCases.flatMap((testCase) => testCase.podNames.length ? testCase.podNames : ["Unmapped pod"])))
    .sort((a, b) => a.localeCompare(b))
    .map((pod) => {
      const cases = activeMemberCases.filter((testCase) => testCase.podNames.includes(pod) || (!testCase.podNames.length && pod === "Unmapped pod"));
      const countStatus = (status: string) => cases.filter((testCase) => latestExecutionCategory(testCase) === status).length;
      return {
        pod,
        cases,
        total: cases.length,
        executed: cases.filter((testCase) => testCase.executionCount > 0).length,
        passed: countStatus("passed"),
        failed: countStatus("failed"),
        blocked: countStatus("blocked"),
        inProgress: countStatus("in-progress"),
        pending: countStatus("pending"),
      };
    });
  const memberPodSprintGroups = (cases: NonNullable<ZephyrData["cases"]>) => {
    const groups = new Map<string, Map<string, (typeof cases)[number]>>();
    for (const testCase of cases) {
      const sprints = testCase.sprints?.length ? testCase.sprints : ["No linked Jira sprint"];
      for (const sprint of sprints) {
        const sprintCases = groups.get(sprint) ?? new Map<string, (typeof cases)[number]>();
        sprintCases.set(testCase.key, testCase);
        groups.set(sprint, sprintCases);
      }
    }
    return Array.from(groups, ([sprint, sprintCases]) => {
      const rows = Array.from(sprintCases.values());
      const countStatus = (status: string) => rows.filter((testCase) => latestExecutionCategory(testCase) === status).length;
      return {
        sprint,
        cases: rows,
        total: rows.length,
        executed: rows.filter((testCase) => testCase.executionCount > 0).length,
        passed: countStatus("passed"),
        failed: countStatus("failed"),
        blocked: countStatus("blocked"),
        inProgress: countStatus("in-progress"),
        pending: countStatus("pending"),
      };
    }).sort((a, b) => {
      if (a.sprint === "No linked Jira sprint") return 1;
      if (b.sprint === "No linked Jira sprint") return -1;
      return a.sprint.localeCompare(b.sprint);
    });
  };
  const memberPodModalSprints = memberPodModal ? memberPodSprintGroups(memberPodModal.cases) : [];
  const executionCounts = (cases: typeof zephyrCases) => cases.reduce((counts, testCase) => {
    const status = latestExecutionCategory(testCase);
    counts[status] = (counts[status] ?? 0) + 1;
    return counts;
  }, {} as Record<string, number>);
  const scopedExecutionCounts = executionCounts(scopedZephyrCases);
  const showEntqaAutomationStatus = selectedZephyrScope?.projectKeys.some((key) => key.toUpperCase() === "ENTQA") ?? false;
  const entqaFolderStatusGroups = (() => {
    if (!showEntqaAutomationStatus) return [];
    const folders = new Map<string, (typeof scopedZephyrCases)[number][]>();
    for (const testCase of scopedZephyrCases.filter((item) => item.projectKey.toUpperCase() === "ENTQA")) {
      const folder = testCase.folder && !/^unfiled$/i.test(testCase.folder) ? testCase.folder : "Unfiled";
      folders.set(folder, [...(folders.get(folder) ?? []), testCase]);
    }
    return Array.from(folders, ([folder, cases]) => {
      const automated = cases.filter((testCase) => /^approved$/i.test(testCase.status));
      const pending = cases.filter((testCase) => /^draft$/i.test(testCase.status));
      return { folder, cases, total: cases.length, automated, pending, other: cases.filter((testCase) => !/^(approved|draft)$/i.test(testCase.status)) };
    }).sort((a, b) => a.folder.localeCompare(b.folder));
  })();
  const openEntqaSprintModal = (folder: string, cases: NonNullable<ZephyrData["cases"]>) => {
    const bySprint = new Map<string, Map<string, (typeof cases)[number]>>();
    for (const testCase of cases) {
      const sprints = testCase.sprints?.length ? testCase.sprints : ["No linked Jira sprint"];
      for (const sprint of sprints) {
        const sprintCases = bySprint.get(sprint) ?? new Map<string, (typeof cases)[number]>();
        sprintCases.set(testCase.key, testCase);
        bySprint.set(sprint, sprintCases);
      }
    }
    const groups = Array.from(bySprint, ([sprint, testCaseMap]) => {
      const sprintCases = Array.from(testCaseMap.values());
      const automated = sprintCases.filter((testCase) => /^approved$/i.test(testCase.status)).length;
      const pending = sprintCases.filter((testCase) => /^draft$/i.test(testCase.status)).length;
      return {
        sprint,
        cases: sprintCases,
        automated,
        pending,
        other: sprintCases.length - automated - pending,
        executed: sprintCases.filter((testCase) => testCase.executionCount > 0).length,
      };
    }).sort((a, b) => {
      if (a.sprint === "No linked Jira sprint") return 1;
      if (b.sprint === "No linked Jira sprint") return -1;
      return a.sprint.localeCompare(b.sprint);
    });
    setEntqaSprintModal({ folder, groups });
  };
  const podSprintPerformance = (() => {
    const groups = new Map<string, { pod: string; sprint: string; cases: Map<string, (typeof scopedZephyrCases)[number]> }>();
    for (const testCase of scopedZephyrCases) {
      const pods = testCase.podNames.length ? testCase.podNames : ["Unmapped pod"];
      const sprints = testCase.sprints?.length ? testCase.sprints : ["No linked Jira sprint"];
      for (const pod of pods) for (const sprint of sprints) {
        const key = `${pod}\u0000${sprint}`;
        if (!groups.has(key)) groups.set(key, { pod, sprint, cases: new Map() });
        groups.get(key)!.cases.set(testCase.key, testCase);
      }
    }
    return Array.from(groups.values()).map((group) => {
      const cases = Array.from(group.cases.values());
      const count = (category: string) => cases.filter((testCase) => latestExecutionCategory(testCase) === category).length;
      const passed = count("passed");
      const executed = cases.filter((testCase) => testCase.executionCount > 0).length;
      return { ...group, cases, total: cases.length, executed, passed, failed: count("failed"), blocked: count("blocked"), inProgress: count("in-progress"), pending: count("pending"), passRate: executed ? Math.round((passed / executed) * 100) : null };
    }).sort((a, b) => a.pod.localeCompare(b.pod) || a.sprint.localeCompare(b.sprint));
  })();
  const scopedCasesWithSprint = scopedZephyrCases.filter((testCase) => testCase.sprints?.length).length;
  const sprintCoveragePercent = scopedZephyrCases.length
    ? Math.round((scopedCasesWithSprint / scopedZephyrCases.length) * 100)
    : 0;
  const zephyrPodPerformance = (() => {
    const byPod = new Map<string, Map<string, (typeof scopedZephyrCases)[number]>>();
    for (const testCase of scopedZephyrCases) {
      const pods = testCase.podNames.length ? testCase.podNames : ["Unmapped pod"];
      for (const pod of pods) {
        const cases = byPod.get(pod) ?? new Map<string, (typeof scopedZephyrCases)[number]>();
        cases.set(testCase.key, testCase);
        byPod.set(pod, cases);
      }
    }
    return Array.from(byPod, ([pod, caseMap]) => {
      const cases = Array.from(caseMap.values());
      const executed = cases.filter((testCase) => testCase.executionCount > 0).length;
      const passed = cases.filter((testCase) => latestExecutionCategory(testCase) === "passed").length;
      return {
        pod,
        cases,
        total: cases.length,
        executed,
        passed,
        failed: cases.filter((testCase) => latestExecutionCategory(testCase) === "failed").length,
        blocked: cases.filter((testCase) => latestExecutionCategory(testCase) === "blocked").length,
        inProgress: cases.filter((testCase) => latestExecutionCategory(testCase) === "in-progress").length,
        pending: cases.filter((testCase) => latestExecutionCategory(testCase) === "pending").length,
        withSprint: cases.filter((testCase) => testCase.sprints?.length).length,
        sprintRows: podSprintPerformance.filter((row) => row.pod === pod),
        progress: cases.length ? Math.round((executed / cases.length) * 100) : 0,
        passRate: executed ? Math.round((passed / executed) * 100) : null,
      };
    }).sort((a, b) => a.pod.localeCompare(b.pod));
  })();

  const capacityItemsByKey = new Map(qualityItems.map((item) => [item.key, item]));
  const capacityPodKey = (item: DefectPodFields) => item.podKey || item.projectKey || defectPodKey(item);
  const capacityPods = [...new Map([...qualityItems, ...qaDefects].map((item) => [
    capacityPodKey(item), { id: capacityPodKey(item), name: defectPodKey(item) },
  ])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const capacityPodMatches = (item: DefectPodFields) => includes(capacityFilters.pod, capacityPodKey(item));
  const sprintNamesForWork = (item: JiraWorkItem) =>
    item.sprints.length ? item.sprints : capacityItemsByKey.get(item.parentKey ?? "")?.sprints ?? [];
  const capacityNames = [...new Set([
    ...qualityItems.filter(capacityPodMatches).flatMap(sprintNamesForWork),
    ...qaDefects.filter(capacityPodMatches).flatMap(sprintNames),
  ])];
  const capacityQuarters = [...new Set(capacityNames.map(quarterOf))]
    .filter((id) => id && id.toLowerCase() !== "all").sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const matchesCapacitySprint = (name: string) =>
    includes(capacityFilters.quarter, quarterOf(name));
  const descending = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });
  const sprintStart = (id: string) => (commonSprintMeta[id] ?? sprintMeta[id])?.startDate ?? "";
  const scopedSprintNames = capacityNames.filter(matchesCapacitySprint);
  const runningSprintIds = new Set(scopedSprintNames.filter((name) => {
    const sprint = sprintMeta[name];
    return sprint?.state === "active" &&
      Date.parse(sprint.startDate ?? "") <= capacityOpenedAt &&
      capacityOpenedAt < Date.parse(sprint.endDate ?? "");
  }).map(sprintGroup));
  const capacitySprints = [...new Set(scopedSprintNames.map(sprintGroup))]
    .sort((a, b) => descending(sprintStart(a), sprintStart(b)) ||
      descending(quarterOf(a), quarterOf(b)) || descending(a, b));
  const runningSprintIndex = capacitySprints.findIndex((id) => runningSprintIds.has(id));
  if (runningSprintIndex > 0) {
    const [runningSprint] = capacitySprints.splice(runningSprintIndex, 1);
    capacitySprints.unshift(runningSprint);
  }
  const selectedCapacitySprints = capacitySprints.filter((id) => includes(capacityFilters.sprint, id));
  const selectedCapacitySprintIds = new Set(selectedCapacitySprints);
  const canEditCapacity = capacityAdjustments !== null;
  const matchesCapacity = (item: DefectPodFields, names: string[]) =>
    capacityPodMatches(item) && names.some((name) =>
      matchesCapacitySprint(name) && selectedCapacitySprintIds.has(sprintGroup(name)));
  const isSubtask = (type: string) => /^sub[ -]?task$/i.test(type);
  const isCanceledWork = (status: string) => /^cancell?ed$/i.test(status.trim());
  const hoursPerDay = 8;
  const daysPerSprint = 10;
  const selectedSourceSprints = capacityNames.filter((name) =>
    matchesCapacitySprint(name) && selectedCapacitySprintIds.has(sprintGroup(name)));
  const openSprintIds = new Set(selectedSourceSprints
    .filter((name) => sprintLifecycle(sprintMeta[name]) === "open").map(sprintGroup));
  const capacitySprintCount = selectedCapacitySprints.length - openSprintIds.size + Number(openSprintIds.size > 0);
  const adjustmentInput = (sprint: string, member: string, field: AdjustmentField) => {
    const key = adjustmentKey(sprint, member);
    const saved = capacityAdjustments?.[key]?.[field];
    return <input key={`${key}:${field}`} type="number" min={0} step="any" inputMode="decimal"
      aria-label={`${field === "leave" ? "Leave" : "SNOW"} days for ${member}, ${sprintFilterLabel(sprint)} ${quarterOf(sprint)}`}
      defaultValue={saved ?? ""} placeholder="0"
      className="w-14 max-w-full rounded border border-slate-300 bg-white px-1 py-1 text-center tabular-nums"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      onBlur={async (event) => {
        const input = event.currentTarget;
        const days = Number(input.value);
        if (!input.validity.valid || !Number.isFinite(days)) {
          input.value = saved?.toString() ?? "";
          setCapacitySaveError("Enter a valid number of days (zero or more).");
          return;
        }
        if (days === (saved ?? 0)) return;
        input.disabled = true;
        setCapacitySaveError(undefined);
        try {
          if (window.self === window.top) {
            const local = readLocalCapacityAdjustments(localCapacityKey);
            (local[key] ??= {})[field] = days;
            window.localStorage.setItem(localCapacityKey, JSON.stringify(local));
            setCapacityAdjustments(local);
          } else {
            const { invoke } = await import("@forge/bridge");
            await invoke("saveQaCapacityAdjustment", { sprint, member, field, days });
            setCapacityAdjustments((previous) => ({
              ...previous, [key]: { ...previous?.[key], [field]: days },
            }));
          }
        } catch (error) {
          console.error("Could not save QA capacity adjustment", error);
          input.value = saved?.toString() ?? "";
          setCapacitySaveError("Your edit could not be saved. Please try again.");
        } finally {
          input.disabled = false;
        }
      }}
    />;
  };
  const baseDays = capacitySprintCount * daysPerSprint;
  const displayDays = (value: number | null) => value === null ? "N/A" : Number(value.toFixed(3));
  const capacityWork = new Map<string, IssueRow>();
  for (const issue of qaDefects) {
    if (!capacityItemsByKey.has(issue.key) && !isCanceledWork(issue.status) && matchesCapacity(issue, sprintNames(issue))) {
      capacityWork.set(issue.key, issue);
    }
  }
  for (const item of capacityItemsByKey.values()) {
    const names = sprintNamesForWork(item);
    if (isCanceledWork(item.status) || !matchesCapacity(item, names)) continue;
    capacityWork.set(item.key, {
      ...item,
      sprint: names.join(", ") || "Backlog",
      assignee: item.assignee || "Unassigned",
      priority: item.priority || "Unspecified",
      createdDate: item.createdDate || "",
      isDone: (doneStatuses ?? []).includes(item.status) ||
        (isSubtask(item.workType) && subtaskDoneStatuses.includes(item.status)),
      originalEstimateHours: (item.originalEstimateSeconds ?? 0) / 3600,
      loggedEffortHours: (item.timeSpentSeconds ?? 0) / 3600,
    });
  }
  const capacityRows = qaRoster.filter((member) => includes(capacityFilters.developer, member.name)).flatMap((member) => {
    const names = new Set([member.name, ...(member.aliasNames ?? [])].map(normalizePerson));
    const work = [...capacityWork.values()].filter((issue) => names.has(normalizePerson(issue.assignee)));
    if (!capacityFilters.pod.includes("all") && !work.length &&
        !member.podKeys.some((key) => capacityFilters.pod.includes(key))) return [];
    const complete = work.filter((issue) => issue.isDone).length;
    const subtasks = work.filter((issue) => isSubtask(issue.workType)).length;
    const bugs = work.filter((issue) => /^(bug|defect)$/i.test(issue.workType)).length;
    const logged = work.some((issue) => issue.loggedEffortHours == null) ? null
      : work.reduce((sum, issue) => sum + (issue.loggedEffortHours ?? 0), 0);
    const estimated = work.reduce((sum, issue) => sum + (issue.originalEstimateHours ?? 0), 0);
    return { name: member.name, work, complete, subtasks, bugs, logged, estimated };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      {/* ---- QA defects ---- */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm shadow-slate-900/5">
        <div className="border-b border-slate-200 bg-white px-5 py-5 sm:px-7">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-xl font-bold tracking-tight text-slate-900">QA Defects</h2>
                <span className="rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">{qaDefectCount} bugs</span>
              </div>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-500">Track defect status and reporter ownership across QA pods. Select a count to inspect the matching Jira issues.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="relative block min-w-0 sm:w-72">
                <span className="sr-only">Search QA reporter by name</span>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="1.6"/><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
                <input
                  list="qa-reporter-name-options"
                  value={defectReporterSearch}
                  onChange={(event) => { setDefectReporterSearch(event.target.value); setModal(null); }}
                  placeholder="Search reporter by name"
                  aria-label="Search QA reporter by name"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <datalist id="qa-reporter-name-options">
                  {allReporterNames.map((name) => <option key={name} value={name} />)}
                </datalist>
              </label>
            </div>
          </div>
        </div>

        <div className="px-5 pt-4 sm:px-7">
          <TabFilters title="QA Defects" keys={["pod", "quarter", "sprintStatus", "sprint"]}
            value={defectFilters}
            options={{
              pod: [{ id: "all", name: "All pods" }, ...defectPods.map(({ key, name }) => ({ id: key, name }))],
              quarter: [{ id: "all", name: "All quarters / PIs" }, ...defectQuarters.map((id) => ({ id, name: id }))],
              sprintStatus: [
                { id: "all", name: "Any Sprint Status" },
                { id: "open", name: "Open Sprints" },
                { id: "closed", name: "Closed Sprints" },
                { id: "unknown", name: "No Sprint / Unknown Status" },
              ],
              sprint: [{ id: "all", name: "All sprints" }, ...defectSprints.map((id) => ({ id, name: sprintFilterLabel(id) }))],
            }}
            onChange={(key, value) => {
              setModal(null);
              setDefectFilters((previous) => {
                if (key === "sprintStatus" && (value === "all" || value === "open" || value === "closed" || value === "unknown")) {
                  return { ...previous, sprintStatus: value, sprint: ["all"] };
                }
                if (!Array.isArray(value)) return previous;
                if (key === "pod") return { ...previous, pod: value, quarter: ["all"], sprint: ["all"] };
                if (key === "quarter") return { ...previous, quarter: value, sprint: ["all"] };
                if (key === "sprint") return { ...previous, sprint: value };
                return previous;
              });
            }}
            onReset={() => {
              setDefectFilters(QA_FILTER_DEFAULTS);
              setDefectReporterSearch("");
              setModal(null);
            }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 sm:px-7">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Defect metrics</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">Select any metric to inspect its Jira defects. With all sprints and any sprint status, the PI filter can use creation dates for defects without a mapped PI.</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 border-b border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 sm:gap-3 sm:p-5">
          {defectMetricCards.map((card) => (
            <button
              key={card.title}
              type="button"
              onClick={() => open(card.title, card.subtitle, card.rows)}
              aria-label={`${card.title}: ${card.value}. ${card.note}. Click to open details.`}
              className={`rounded-xl border bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 sm:p-3.5 ${toneClasses[card.tone]}`}
            >
              <p className="text-[9px] font-bold uppercase leading-4 tracking-[0.1em] sm:text-[10px]">{card.title}</p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-[1.7rem]">{card.value}</p>
              <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-slate-500 sm:text-[11px]">{card.note}</p>
            </button>
          ))}
        </div>

        {qaDefects.length === 0 ? (
          <div className="px-5 py-12 text-center sm:px-7">
            <p className="text-sm font-semibold text-slate-800">No defects found</p>
            <p className="mx-auto mt-2 max-w-xl text-xs leading-5 text-slate-500">Check the Jira query and the API account’s project access. The defect filter is configured with <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">JIRA_QA_DEFECT_JQL</code>.</p>
          </div>
        ) : defectRows.length === 0 ? (
          <div className="px-5 py-12 text-center sm:px-7">
            <p className="text-sm font-semibold text-slate-800">No reporters match “{defectReporterSearch}”</p>
            <button type="button" onClick={() => setDefectReporterSearch("")} className="mt-2 text-xs font-semibold text-indigo-700 hover:text-indigo-900">Clear reporter search</button>
          </div>
        ) : (
          <div className="p-5 pt-0 sm:px-7 sm:pb-7">
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex flex-col gap-1 border-b border-slate-200 bg-slate-50/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Reported Defects by Pod</h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">QA roster reporters only · click a count to view those defects</p>
                </div>
                <p className="text-[10px] text-slate-400">{fetchedAt ? `Updated ${new Date(fetchedAt).toLocaleString()}` : "Live Jira data"}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="bg-white text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr><th className="sticky left-0 z-10 bg-white px-4 py-3">Reporter</th>{defectColumns.map((pod) => <th key={pod.key} className="px-4 py-3 text-center">{pod.name}</th>)}<th className="px-4 py-3 text-center">Total</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reporterNames.map((reporter) => {
                      const rowIssues = reporterIssues.get(reporter) ?? [];
                      return <tr key={reporter} className="transition hover:bg-indigo-50/40">
                        <th className="sticky left-0 bg-white px-4 py-3 text-left font-semibold text-slate-800"><span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-indigo-100 to-blue-100 text-[10px] font-bold text-indigo-800">{reporter.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</span><span className="ml-2.5 align-middle">{reporter}</span></th>
                        {defectColumns.map((pod) => {
                          const cellIssues = rowIssues.filter((issue) => defectPodKey(issue) === pod.key);
                          return <td key={pod.key} className="px-4 py-2 text-center"><button type="button" disabled={!cellIssues.length} onClick={() => open(`${reporter} · ${pod.name}`, `${cellIssues.length} reported defects`, cellIssues)} className={`min-w-9 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${cellIssues.length ? "bg-indigo-50 text-indigo-700 hover:bg-indigo-100" : "text-slate-300"}`}>{cellIssues.length}</button></td>;
                        })}
                        <td className="px-4 py-2 text-center"><button type="button" onClick={() => open(`${reporter} · All Pods`, `${rowIssues.length} reported defects`, rowIssues)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 transition hover:bg-slate-100">{rowIssues.length}</button></td>
                      </tr>;
                    })}
                    {reporterNames.length === 0 && (
                      <tr><td colSpan={defectColumns.length + 2} className="px-4 py-4 text-slate-600">No QA roster members reported defects in this selection.</td></tr>
                    )}
                    <tr className="bg-slate-50 font-bold text-slate-800"><th className="sticky left-0 bg-slate-50 px-4 py-3 text-left">QA roster total</th>{defectColumns.map((pod) => { const podRows = rosterDefectRows.filter((issue) => defectPodKey(issue) === pod.key); return <td key={pod.key} className="px-4 py-2 text-center"><button type="button" onClick={() => open(`${pod.name} · QA Defects`, `${podRows.length} defects in pod`, podRows)} className="rounded-lg px-2.5 py-1.5 text-xs font-bold hover:bg-white">{podRows.length}</button></td>; })}<td className="px-4 py-2 text-center text-xs">{rosterDefectRows.length}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 p-5 sm:p-7">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">Defect Severity &amp; Priority Distribution</h3>
            <p className="mt-1 text-[11px] text-slate-500">Grouped by Jira priority. The current issue feed does not map a separate severity field.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {defectPriorities.map((pd) => {
              const priorityRows = defectAnalysisRows.filter((issue) => (issue.priority || "Unspecified").toLowerCase() === pd.priority.toLowerCase());
              return (
                <button
                  key={pd.priority}
                  type="button"
                  onClick={() => open(`${pd.priority} Priority`, `${pd.count} QA defects with ${pd.priority.toLowerCase()} Jira priority`, priorityRows)}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-indigo-300 hover:bg-white hover:shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: pd.color }} />
                      {pd.priority}
                    </span>
                    <span className="text-lg font-bold" style={{ color: pd.color }}>{pd.count}</span>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Matching Jira defects · click to inspect</p>
                </button>
              );
            })}
          </div>
        </div>

      </section>

      {/* ---- Zephyr test case portfolio ---- */}
      {zephyrLoading && !zephyr?.available && (
        <section className="rounded-xl border border-jira-blue/25 bg-jira-blue-bg/50 px-5 py-4 text-sm text-jira-text">
          Jira dashboard data is ready. Zephyr test cases are loading in the background and will appear here when available.
        </section>
      )}
      {zephyr?.available && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-5 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Zephyr test cases</h2>
                <p className="mt-1 text-sm text-slate-500">Explore execution progress by pod and sprint. Select a metric or table row to inspect its cases.</p>
              </div>
              <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700">
                {scopedZephyrCases.length} matching cases · {scopedZephyrCases.reduce((total, testCase) => total + testCase.executionCount, 0)} runs in scope
              </span>
            </div>
            <div className="mt-4 grid items-end gap-2 sm:grid-cols-2 xl:grid-cols-5">
              <select value={selectedZephyrMember ?? ""} onChange={(event) => setSelectedZephyrMember(event.target.value || null)} aria-label="Search people" className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"><option value="">Search people</option>{zephyrPeopleOptions.map((member) => <option key={member.name} value={member.name}>{member.name}{member.podNames.length ? ` · ${member.podNames.join(", ")}` : ""}</option>)}</select>
              <select value={zephyrScope} onChange={(event) => { setZephyrScope(event.target.value); setZephyrQuarter("all"); setZephyrSprint("all"); }} aria-label="Filter by QA pod or project" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"><option value="all">All pods</option>{zephyrScopeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
              <select value={zephyrQuarter} onChange={(event) => { setZephyrQuarter(event.target.value); setZephyrSprint("all"); }} aria-label="Filter by quarter or program increment" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"><option value="all">All quarters / PIs</option>{quarterOptions.map((quarter) => <option key={quarter} value={quarter}>{quarter}</option>)}</select>
              <Select label="Sprint Status" value={zephyrSprintStatus}
                items={[
                  { id: "all", name: "Any Sprint Status" },
                  { id: "open", name: "Open Sprints" },
                  { id: "closed", name: "Closed Sprints" },
                ]}
                onChange={(status) => {
                  if (status !== "all" && status !== "open" && status !== "closed") return;
                  setZephyrSprintStatus(status);
                  setZephyrSprint("all");
                }}
              />
              <Select label="Jira Sprint" value={zephyrSprint} onChange={setZephyrSprint} items={[
                { id: "all", name: "All sprints" },
                ...zephyrSprintOptions.map((sprint) => ({ id: sprint, name: sprintFilterLabel(sprint) })),
                ...(zephyrSprintStatus === "all" && zephyrQuarter === "all"
                  ? [{ id: "__no_sprint__", name: "No linked Jira sprint" }] : []),
              ]} />
              <select value={zephyrExecutionStatus} onChange={(event) => setZephyrExecutionStatus(event.target.value)} aria-label="Filter by execution status" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"><option value="all">All execution statuses</option><option value="blocked">Blocked</option><option value="failed">Failed</option><option value="in-progress">In progress</option><option value="pending">Not run yet</option><option value="passed">Passed</option></select>
            </div>
            {(zephyrSprint !== "all" || zephyrQuarter !== "all" || zephyrSprintStatus !== "all") && zephyrSprint !== "__no_sprint__" && (
              <p className="mt-2 text-xs text-slate-600">Run counts include executions with a recorded date inside the linked Jira sprint window.</p>
            )}
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700">Sprint coverage</span>
                <span className="text-slate-600"><b className="text-slate-900">{scopedCasesWithSprint}</b> of {scopedZephyrCases.length} cases linked to a sprint <span className="mx-1 text-slate-300">·</span> {scopedZephyrCases.length - scopedCasesWithSprint} with no linked Jira sprint</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Cases linked to a Jira sprint" aria-valuemin={0} aria-valuemax={100} aria-valuenow={sprintCoveragePercent}>
                <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${sprintCoveragePercent}%` }} />
              </div>
              {scopedCasesWithSprint < scopedZephyrCases.length && <p className="mt-2 text-[11px] leading-4 text-slate-500">“No linked Jira sprint” means no readable Jira Sprint was found on the test case or its Traceability-linked work item.</p>}
            </div>
          </div>
          {activeZephyrMember && (
            <section className="border-t border-slate-200 bg-white px-4 py-4 sm:px-6">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                <div><h3 className="text-sm font-bold text-slate-900">QA activity · {activeZephyrMember.name}</h3><p className="mt-1 text-xs text-slate-500">Choose a pod card to see sprint-by-sprint progress. Completed means the latest result is passed, failed, or blocked.</p></div>
                <span className="text-[11px] text-slate-500">{activeMemberCases.length} matching cases</span>
              </div>
              <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: "Test cases", count: activeMemberCases.length, color: "text-indigo-700" },
                  { label: "Completed", count: activeMemberCompletedCount, color: "text-emerald-700" },
                  { label: "In progress", count: activeMemberCounts["in-progress"] ?? 0, color: "text-sky-700" },
                  { label: "Not run yet", count: activeMemberCounts.pending ?? 0, color: "text-slate-700" },
                ].map((item) => <div key={item.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5"><p className="text-[10px] font-semibold text-slate-500">{item.label}</p><p className={`mt-0.5 text-lg font-bold ${item.color}`}>{item.count}</p></div>)}
              </div>
              {activeMemberPodGroups.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {activeMemberPodGroups.map((group) => {
                  const completed = group.passed + group.failed + group.blocked;
                  const progress = group.total ? Math.round((completed / group.total) * 100) : 0;
                  return <button key={group.pod} type="button" onClick={() => setMemberPodModal({ person: activeZephyrMember.name, pod: group.pod, cases: group.cases })} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h4 className="truncate text-sm font-bold text-slate-900">{group.pod}</h4><p className="mt-1 text-xs text-slate-500">{group.total} test cases</p></div><span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-bold text-indigo-700">{completed} completed</span></div>
                    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500"><span>{group.passed} passed</span>{group.failed > 0 && <span className="font-semibold text-rose-700">{group.failed} failed</span>}{group.blocked > 0 && <span className="font-semibold text-amber-700">{group.blocked} blocked</span>}{group.inProgress > 0 && <span className="font-semibold text-sky-700">{group.inProgress} in progress</span>}{group.pending > 0 && <span>{group.pending} not run</span>}</div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${progress}%` }} /></div>
                    <p className="mt-3 text-[10px] font-semibold text-indigo-700">View sprint progress →</p>
                  </button>;
                })}
              </div> : <p className="rounded-xl border border-dashed border-slate-300 px-4 py-7 text-center text-sm text-slate-500">No Zephyr cases match this QA member and the selected filters.</p>}
            </section>
          )}
          <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-6 sm:p-5">
            {[
              { label: "Total test cases", value: scopedZephyrCases.length, category: "all", color: "text-indigo-700" },
              { label: "Passed", value: scopedExecutionCounts.passed ?? 0, category: "passed", color: "text-emerald-700" },
              { label: "Failed", value: scopedExecutionCounts.failed ?? 0, category: "failed", color: "text-rose-700" },
              { label: "Blocked", value: scopedExecutionCounts.blocked ?? 0, category: "blocked", color: "text-amber-700" },
              { label: "In progress", value: scopedExecutionCounts["in-progress"] ?? 0, category: "in-progress", color: "text-sky-700" },
              { label: "Not run yet", value: scopedExecutionCounts.pending ?? 0, category: "pending", color: "text-slate-700" },
            ].map((card) => {
              const matchingCases = card.category === "all" ? scopedZephyrCases
                : scopedZephyrCases.filter((testCase) => latestExecutionCategory(testCase) === card.category);
              return (
                <button key={card.label} type="button" onClick={() => openZephyrModal(card.label, `${matchingCases.length} matching test cases in the selected filters`, matchingCases)} className="rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-indigo-300">
                  <p className={`text-[10px] font-bold uppercase tracking-wide ${card.color}`}>{card.label}</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900">{card.value}</p>
                  <p className="mt-1 text-[10px] text-slate-500">Click to view cases</p>
                </button>
              );
            })}
          </div>
          {showEntqaAutomationStatus && (
            <div className="border-t border-slate-200 bg-white px-4 py-4 sm:px-6">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-slate-900">ENTQA automation by pod</h3>
                <p className="mt-1 text-xs text-slate-500">Grouped by Zephyr folder (for example, SRG, Finance_ERP, DTP, DTR, and Platform_SF). Select a pod to see its sprint breakdown. Approved = Automated · Draft = Pending.</p>
              </div>
              {entqaFolderStatusGroups.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 px-4 py-7 text-center text-sm text-slate-500">No ENTQA test cases match the current filters.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {entqaFolderStatusGroups.map((group) => {
                    const automatedPercent = group.total ? (group.automated.length / group.total) * 100 : 0;
                    const pendingPercent = group.total ? (group.pending.length / group.total) * 100 : 0;
                    const otherPercent = group.total ? (group.other.length / group.total) * 100 : 0;
                    return (
                      <article key={group.folder} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <button type="button" onClick={() => openEntqaSprintModal(group.folder, group.cases)} className="truncate text-left text-sm font-bold text-slate-900 hover:text-indigo-700">{group.folder}</button>
                            <p className="mt-0.5 text-xs text-slate-500">{group.total} total test cases</p>
                          </div>
                          <button type="button" onClick={() => openEntqaSprintModal(group.folder, group.cases)} className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50">Sprint breakdown</button>
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-2">
                          <button type="button" onClick={() => openZephyrModal(`ENTQA · ${group.folder} · Automated`, `${group.automated.length} Approved test cases`, group.automated)} className="rounded-lg border border-emerald-100 bg-emerald-50/70 p-2 text-left transition hover:bg-emerald-100">
                            <p className="text-[10px] font-semibold text-emerald-800">Automated</p><p className="mt-1 text-lg font-bold leading-none text-emerald-900">{group.automated.length}</p>
                          </button>
                          <button type="button" onClick={() => openZephyrModal(`ENTQA · ${group.folder} · Pending`, `${group.pending.length} Draft test cases`, group.pending)} className="rounded-lg border border-amber-100 bg-amber-50/70 p-2 text-left transition hover:bg-amber-100">
                            <p className="text-[10px] font-semibold text-amber-800">Pending</p><p className="mt-1 text-lg font-bold leading-none text-amber-900">{group.pending.length}</p>
                          </button>
                          <button type="button" onClick={() => openZephyrModal(`ENTQA · ${group.folder} · Other statuses`, `${group.other.length} test cases in other Zephyr statuses`, group.other)} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-left transition hover:bg-slate-100">
                            <p className="text-[10px] font-semibold text-slate-600">Other</p><p className="mt-1 text-lg font-bold leading-none text-slate-800">{group.other.length}</p>
                          </button>
                        </div>
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${group.automated.length} automated, ${group.pending.length} pending, ${group.other.length} other out of ${group.total} cases`}>
                          <div className="flex h-full w-full">
                            <span className="h-full bg-emerald-500" style={{ width: `${automatedPercent}%` }} />
                            <span className="h-full bg-amber-400" style={{ width: `${pendingPercent}%` }} />
                            <span className="h-full bg-slate-300" style={{ width: `${otherPercent}%` }} />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {entqaSprintModal && (
            <DetailModal
              title={`ENTQA · ${entqaSprintModal.folder} · Sprint breakdown`}
              subtitle={`${entqaSprintModal.groups.length} sprint groups · choose a sprint to inspect its cases`}
              onClose={() => setEntqaSprintModal(null)}
              wide
            >
              <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
                {entqaSprintModal.groups.map((group) => (
                  <button
                    key={group.sprint}
                    type="button"
                    onClick={() => {
                      setEntqaSprintModal(null);
                      openZephyrModal(`ENTQA · ${entqaSprintModal.folder} · ${group.sprint}`, `${group.cases.length} test cases · ${group.executed} executed`, group.cases);
                    }}
                    className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-indigo-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-bold leading-5 text-slate-900">{group.sprint}</h4>
                      <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-bold text-indigo-700">{group.cases.length} cases</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{group.executed} executed</p>
                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
                      <div><p className="text-[10px] text-slate-500">Automated</p><p className="text-sm font-bold text-emerald-700">{group.automated}</p></div>
                      <div><p className="text-[10px] text-slate-500">Pending</p><p className="text-sm font-bold text-amber-700">{group.pending}</p></div>
                      <div><p className="text-[10px] text-slate-500">Other</p><p className="text-sm font-bold text-slate-700">{group.other}</p></div>
                    </div>
                    <p className="mt-3 text-[10px] font-semibold text-indigo-700">Open test cases →</p>
                  </button>
                ))}
              </div>
            </DetailModal>
          )}
          {memberPodModal && (
            <DetailModal
              title={`${memberPodModal.person} · ${memberPodModal.pod}`}
              subtitle={`${memberPodModal.cases.length} matching test cases · choose a sprint to inspect the cases`}
              onClose={() => setMemberPodModal(null)}
              wide
            >
              <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
                {memberPodModalSprints.map((group) => (
                  <button
                    key={group.sprint}
                    type="button"
                    onClick={() => {
                      setMemberPodModal(null);
                      openZephyrModal(`${memberPodModal.person} · ${memberPodModal.pod} · ${group.sprint}`, `${group.total} test cases · ${group.executed} executed`, group.cases);
                    }}
                    className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-indigo-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
                  >
                    <div className="flex items-start justify-between gap-2"><h4 className="text-sm font-bold leading-5 text-slate-900">{group.sprint}</h4><span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-bold text-indigo-700">{group.total} cases</span></div>
                    <p className="mt-1 text-xs text-slate-500">{group.executed} executed · {group.passed + group.failed + group.blocked} completed</p>
                    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-100 pt-3 text-[10px] text-slate-500"><span className="font-semibold text-emerald-700">{group.passed} passed</span>{group.failed > 0 && <span className="font-semibold text-rose-700">{group.failed} failed</span>}{group.blocked > 0 && <span className="font-semibold text-amber-700">{group.blocked} blocked</span>}{group.inProgress > 0 && <span className="font-semibold text-sky-700">{group.inProgress} in progress</span>}{group.pending > 0 && <span>{group.pending} not run</span>}</div>
                    <p className="mt-3 text-[10px] font-semibold text-indigo-700">View test cases →</p>
                  </button>
                ))}
              </div>
            </DetailModal>
          )}
          <div className="border-t border-slate-200 px-4 py-4 sm:px-6">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div><h3 className="text-sm font-bold text-slate-900">Pod and sprint test progress</h3><p className="mt-1 text-xs text-slate-500">Expand a pod to compare sprint results. Each case uses its latest run; a case linked to multiple sprints appears in each sprint group.</p></div>
              <span className="text-[11px] text-slate-500">{zephyrPodPerformance.length} pods · {podSprintPerformance.length} sprint groups</span>
            </div>
            {zephyrPodPerformance.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 py-8 text-center text-sm text-slate-500">No cases match these filters.</p> : (
              <div className="space-y-2.5">
                {zephyrPodPerformance.map((pod) => {
                  const isExpanded = expandedZephyrPod === pod.pod;
                  return (
                    <section key={pod.pod} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <button type="button" aria-expanded={isExpanded} onClick={() => setExpandedZephyrPod(isExpanded ? null : pod.pod)} className="w-full px-4 py-3.5 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 sm:px-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition ${isExpanded ? "rotate-90 bg-indigo-50 text-indigo-700" : "bg-slate-100"}`} aria-hidden="true">›</span>
                            <div className="min-w-0"><h4 className="truncate text-sm font-bold text-slate-900">{pod.pod}</h4><p className="mt-0.5 text-[11px] text-slate-500">{pod.total} test cases · {pod.withSprint} assigned to a sprint · {pod.total - pod.withSprint} with no linked sprint</p></div>
                          </div>
                          <div className="grid grid-cols-3 gap-3 text-right sm:min-w-[330px]">
                            <div><p className="text-[10px] text-slate-500">Executed</p><p className="text-xs font-bold text-slate-800">{pod.executed}/{pod.total}</p></div>
                            <div><p className="text-[10px] text-slate-500">Passed</p><p className="text-xs font-bold text-emerald-700">{pod.passed}</p></div>
                            <div><p className="text-[10px] text-slate-500">Pass rate</p><p className="text-xs font-bold text-slate-800">{pod.passRate === null ? "—" : `${pod.passRate}%`}</p></div>
                          </div>
                        </div>
                        <div className="ml-11 mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100 sm:mr-[342px]">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pod.progress}%` }} />
                        </div>
                      </button>
                      {isExpanded && (
                        <div className="border-t border-slate-100 bg-slate-50/70 p-3 sm:p-4">
                          {pod.sprintRows.length === 0 ? <p className="px-2 py-4 text-center text-xs text-slate-500">No sprint groups match the selected filters.</p> : (
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                              {pod.sprintRows.map((row) => (
                                <button key={`${row.pod}-${row.sprint}`} type="button" onClick={() => openZephyrModal(`${row.pod} · ${row.sprint}`, `${row.total} cases · ${row.executed} executed`, row.cases)} className="rounded-lg border border-slate-200 bg-white p-3 text-left transition hover:border-indigo-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                                  <div className="flex items-start justify-between gap-2"><span className="text-xs font-semibold leading-5 text-slate-800">{row.sprint}</span><span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">{row.total} cases</span></div>
                                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500"><span>{row.executed} executed</span><span className="font-semibold text-emerald-700">{row.passed} passed</span>{row.failed > 0 && <span className="font-semibold text-rose-700">{row.failed} failed</span>}{row.blocked > 0 && <span className="font-semibold text-amber-700">{row.blocked} blocked</span>}{row.inProgress > 0 && <span className="font-semibold text-sky-700">{row.inProgress} in progress</span>}{row.pending > 0 && <span>{row.pending} not run</span>}</div>
                                  <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-[10px]"><span className="text-slate-500">Pass rate</span><span className="font-bold text-slate-800">{row.passRate === null ? "No executions yet" : `${row.passRate}%`}</span></div>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
          {zephyrModal && (
            <DetailModal title={zephyrModal.title} subtitle={zephyrModal.subtitle} onClose={() => setZephyrModal(null)} wide>
              <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-5">
                <input
                  value={zephyrModalSearch}
                  onChange={(event) => setZephyrModalSearch(event.target.value)}
                  placeholder="Search cases, owners, sprints, or linked issues"
                  aria-label="Search test cases in this popup"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <span className="text-xs text-slate-500">{zephyrModalCases.length} of {zephyrModal.cases.length} cases</span>
              </div>
              <div className="divide-y divide-slate-100">
                {zephyrModalCases.length === 0 ? <p className="p-6 text-sm text-slate-500">{zephyrModal.cases.length ? "No test cases match your search." : "No matching test cases."}</p> : zephyrModalCases.map((testCase) => (
                  <article key={`${testCase.projectKey}-${testCase.id}`} className="p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-bold text-indigo-700"><JiraWorkLink issueKey={testCase.key} jiraDomain={jiraDomain}>{testCase.key}</JiraWorkLink> <span className="font-normal text-slate-500">· {testCase.projectName} ({testCase.projectKey})</span></p><h4 className="mt-1 text-sm font-semibold text-slate-900">{testCase.name}</h4></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-700">{testCase.latestExecution?.status ?? "Not run yet"}</span></div>
                    <div className="mt-3 grid gap-x-5 gap-y-2 text-xs text-slate-600 sm:grid-cols-2"><p><b>Pod:</b> {testCase.podNames.join(", ") || "Unmapped pod"}</p><p><b>Sprint:</b> {testCase.sprints?.join(", ") || "No linked Jira sprint"}</p><p><b>Owner:</b> {testCase.ownerName}</p><p><b>Priority / folder:</b> {testCase.priority} · {testCase.folder}</p><p className="sm:col-span-2"><b>Linked Jira issues:</b> {testCase.linkedIssueKeys.length ? testCase.linkedIssueKeys.map((key, index) => <span key={key}>{index > 0 ? ", " : ""}<JiraWorkLink issueKey={key} jiraDomain={jiraDomain}>{key}</JiraWorkLink></span>) : "None"}</p><p><b>Executions:</b> {testCase.executionCount}</p></div>
                    {testCase.objective && <p className="mt-3 text-xs text-slate-600"><b>Objective:</b> {testCase.objective}</p>}
                    {testCase.executions.length > 0 && <div className="mt-3 rounded-lg bg-slate-50 p-3"><p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">Execution history</p><div className="space-y-1.5">{testCase.executions.map((execution) => <p key={execution.id} className="text-xs text-slate-600">{execution.status} · {execution.executedBy} · {execution.executedOn ? new Date(execution.executedOn).toLocaleDateString() : "Date unavailable"} · {execution.cycle || "No cycle"}</p>)}</div></div>}
                  </article>
                ))}
              </div>
            </DetailModal>
          )}
        </section>
      )}

      {/* ---- QA Team Capacity & Workload (phase 1) ---- */}
      {qaCapacity && (
        <>
          {zephyr?.message && !zephyrLoading && (
            <div className="rounded-md border border-jira-amber/40 bg-jira-amber/10 px-4 py-3">
              <p className="text-xs font-bold text-jira-text">
                {zephyr.available ? "Some Zephyr project data is unavailable" : "Zephyr execution data is unavailable"}
              </p>
              <p className="text-[11px] text-jira-text-muted mt-1">
                {zephyr.message}
                {!zephyr.available && " Check the Zephyr API configuration and the signed-in account’s project access."}
              </p>
            </div>
          )}
          <section className="space-y-4 rounded-xl border border-jira-border bg-white p-5">
            <h2 className="text-lg font-bold">QA Team Capacity &amp; Workload</h2>
            <TabFilters title="QA Capacity" keys={["pod", "quarter", "sprint", "developer"]}
              preserveOrder={["quarter", "sprint"]}
              labels={{ developer: "QA Members" }}
              value={capacityFilters}
              options={{
                pod: [{ id: "all", name: "All pods" }, ...capacityPods],
                quarter: [{ id: "all", name: "All quarters / PIs" }, ...capacityQuarters.map((id) => ({ id, name: id }))],
                sprint: [{ id: "all", name: "All sprints" }, ...capacitySprints.map((id) => ({
                  id, name: sprintFilterLabel(id), sub: quarterOf(id) || undefined,
                }))],
                developer: [{ id: "all", name: "All members" }, ...qaRoster.map(({ name }) => ({ id: name, name }))],
              }}
              onChange={(key, value) => {
                setModal(null);
                setCapacityFilters((previous) => {
                  if (!Array.isArray(value)) return previous;
                  if (key === "pod") return { ...previous, pod: value, quarter: ["all"], sprint: ["all"] };
                  if (key === "quarter") return { ...previous, quarter: value, sprint: ["all"] };
                  if (key === "developer" || key === "sprint") return { ...previous, [key]: value };
                  return previous;
                });
              }}
              onReset={() => { setCapacityFilters(QA_FILTER_DEFAULTS); setModal(null); }}
            />
            <p className="text-xs text-slate-600">
              One day equals 8 hours. Open sprints share one 10-day capacity allowance. Leave and SNOW are saved per member and sprint. Press Enter or leave the field to save.
              Select a combined value to edit its sprint entries.
            </p>
            {capacityLoadStatus === "loading" && <p role="status" className="text-xs text-slate-600">Loading saved Leave and SNOW…</p>}
            {capacityLoadStatus === "error" && <p role="alert" className="text-xs text-red-700">Could not load saved Leave and SNOW. Reload to try again.</p>}
            {capacitySaveError && <p role="alert" className="text-xs text-red-700">{capacitySaveError}</p>}
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-center text-xs">
                <thead className="bg-slate-100">
                  <tr className="text-xs uppercase tracking-wide text-slate-600">
                    <th colSpan={3} scope="colgroup" className="px-2 py-2">Assigned work</th>
                    <th colSpan={3} scope="colgroup" className="border-l border-slate-200 px-3 py-2">Sprint capacity</th>
                    <th colSpan={5} scope="colgroup" className="border-l border-slate-200 px-3 py-2">Allocation and utilization</th>
                  </tr>
                  <tr className="border-y border-slate-200">
                    {["QA member", "Assigned", "Completed", "Sprint Days", "Leave", "Capacity", "Jira estimate", "SNOW", "Allocated", "Logged", "Utilization"].map((label) =>
                      <th key={label} scope="col" className="border-l border-slate-200 px-1.5 py-2 first:border-l-0">{label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {capacityRows.map((row) => {
                    const totalAdjustment = (field: AdjustmentField) => selectedCapacitySprints.reduce(
                      (sum, sprint) => sum + Number(capacityAdjustments?.[adjustmentKey(sprint, row.name)]?.[field] || 0), 0);
                    const totals = { leave: totalAdjustment("leave"), snow: totalAdjustment("snow") };
                    const capacity = baseDays - totals.leave;
                    const jiraDays = row.estimated / hoursPerDay;
                    const loggedDays = row.logged === null ? null : row.logged / hoursPerDay;
                    const allocated = jiraDays + totals.snow;
                    const difference = capacity - allocated;
                    const utilizationDays = Math.round(Math.abs(difference));
                    const utilization = utilizationDays === 0 ? "Fully allocated" : difference < 0 ? "Overutilized" : "Underutilized";
                    const tone = utilizationDays === 0 ? "bg-green-100 text-green-800" : difference < 0 ? "bg-red-100 text-red-800" : "bg-orange-100 text-orange-800";
                    const adjustmentCell = (field: AdjustmentField, label: string) => {
                      if (!canEditCapacity) return "N/A";
                      if (!selectedCapacitySprints.length) return displayDays(totals[field]);
                      if (selectedCapacitySprints.length === 1) return adjustmentInput(selectedCapacitySprints[0], row.name, field);
                      return <button type="button"
                        aria-label={`Edit ${label} for ${row.name}, ${displayDays(totals[field])} days total`}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-jira-blue hover:bg-slate-100"
                        onClick={(event) => { event.stopPropagation(); setAdjustmentEditor(row.name); }}>
                        {displayDays(totals[field])}
                      </button>;
                    };
                    const showWork = () => open(`QA Workload · ${row.name}`,
                      `${row.work.length} assigned · ${row.complete} completed · ${row.subtasks} subtasks · ${row.bugs} bugs · ${displayDays(loggedDays)} logged days`,
                      row.work, false);
                    return <tr key={row.name} onClick={showWork} className="cursor-pointer even:bg-slate-50 hover:bg-blue-50">
                      <th scope="row" className="px-2 py-2 text-left font-medium">
                        <button type="button" className="text-jira-blue hover:underline" onClick={(event) => { event.stopPropagation(); showWork(); }}>{row.name}</button>
                      </th>
                      {[row.work.length, row.complete, baseDays,
                        adjustmentCell("leave", "Holidays and Leave"),
                        displayDays(canEditCapacity ? capacity : null), displayDays(jiraDays), adjustmentCell("snow", "SNOW"),
                        displayDays(canEditCapacity ? allocated : null), displayDays(loggedDays),
                        canEditCapacity && capacitySprintCount ? <span className={`inline-block rounded-lg px-1.5 py-1 text-xs font-semibold ${tone}`}>
                          {utilizationDays} d<br />{utilization}
                        </span> : "N/A"]
                        .map((value, index) => <td key={index} className="border-l border-slate-200 px-1.5 py-2 tabular-nums">{value}</td>)}
                    </tr>;
                  })}
                  {!capacityRows.length && <tr><td colSpan={11} className="px-3 py-4">No QA members match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {adjustmentEditor && (
        <DetailModal title={`Leave and SNOW · ${adjustmentEditor}`}
          subtitle="Enter days for each sprint. Press Enter or leave the field to save."
          onClose={() => setAdjustmentEditor(null)}>
          {capacitySaveError && <p role="alert" className="p-2 text-xs text-red-700">{capacitySaveError}</p>}
          <table className="w-full text-center text-sm">
            <thead className="bg-slate-100">
              <tr><th scope="col" className="p-2 text-left">Sprint</th><th scope="col">Leave</th><th scope="col">SNOW</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {selectedCapacitySprints.map((sprint) => (
                <tr key={sprint}>
                  <th scope="row" className="p-2 text-left font-medium">
                    {sprintFilterLabel(sprint)} <span className="text-slate-500">{quarterOf(sprint)}</span>
                  </th>
                  <td>{adjustmentInput(sprint, adjustmentEditor, "leave")}</td>
                  <td>{adjustmentInput(sprint, adjustmentEditor, "snow")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DetailModal>
      )}
      {modal && (
        <IssuesModal
          title={modal.title}
          subtitle={modal.subtitle}
          issues={modal.issues}
          showSprintRemark={modal.showSprintRemark}
          jiraDomain={jiraDomain}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
