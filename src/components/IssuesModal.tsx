"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DetailModal } from "./DetailModal";
import { IssueRow, MetricInsight } from "@/lib/jira/types";
import { getMetricDefinition } from "@/lib/jira/metricDefinitions";
import { JiraWorkLink } from "./JiraWorkLink";

interface IssuesModalProps {
  overview?: ReactNode;
  showSprintRemark?: boolean;
  title: string;
  subtitle?: string;
  issues: IssueRow[];
  jiraDomain?: string;
  onClose: () => void;
  emptyText?: string;
  insight?: MetricInsight;
  /** Use original and logged effort columns, hiding the redundant assignee. */
  developerEffortColumns?: boolean;
}

type StateFilter = "all" | "open" | "done";
type SortOrder =
  | "default"
  | "sp-desc"
  | "sp-asc"
  | "hrs-desc"
  | "hrs-asc"
  | "logged-desc"
  | "logged-asc"
  | "key";

const UNIT_LABEL: Record<"pp" | "%" | "SP", string> = {
  pp: "percentage points",
  "%": "percent change",
  SP: "story points",
};

function unique(values: string[]) {
  return Array.from(new Set(values.filter(Boolean))).sort();
}

function sprintNames(value: string) {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function IssuesModal({
  title,
  subtitle,
  issues,
  jiraDomain,
  onClose,
  emptyText,
  insight,
  overview,
  developerEffortColumns = false,
  showSprintRemark = false,
}: IssuesModalProps) {
  const tableViewportRef = useRef<HTMLDivElement>(null);
  const pinnedScrollbarRef = useRef<HTMLDivElement>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<StateFilter>("all");
  const [status, setStatus] = useState("all");
  const [workType, setWorkType] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [sprint, setSprint] = useState("all");
  const [reason, setReason] = useState("all");
  const [sort, setSort] = useState<SortOrder>("default");

  const detail: MetricInsight = insight ?? getMetricDefinition(title);
  const totalSP = issues.reduce((a, i) => a + (i.storyPoints || 0), 0);
  const doneIssues = issues.filter((i) => i.isDone);
  const doneSP = doneIssues.reduce((a, i) => a + (i.storyPoints || 0), 0);
  const totalHours = Math.round(
    issues.reduce((a, i) => a + (i.originalEstimateHours || 0), 0) * 10
  ) / 10;
  const loggedHoursTotal = Math.round(
    issues.reduce((a, i) => a + (i.loggedEffortHours || 0), 0) * 10
  ) / 10;
  const completedHours = Math.round(
    doneIssues.reduce((a, i) => a + (i.originalEstimateHours || 0), 0) * 10
  ) / 10;
  const unestimatedCount = issues.filter(
    (i) => !(i.hasOriginalEstimate ?? (i.originalEstimateHours || 0) > 0),
  ).length;
  const hasHours = totalHours > 0;
  const completion = issues.length > 0 ? Math.round((doneIssues.length / issues.length) * 100) : 0;
  const hasReason = issues.some((i) => i.reason);
  const hasDueDate = issues.some((i) => i.dueDate);

  const statuses = useMemo(() => unique(issues.map((i) => i.status)), [issues]);
  const workTypes = useMemo(() => unique(issues.map((i) => i.workType)), [issues]);
  const assignees = useMemo(() => unique(issues.map((i) => i.assignee)), [issues]);
  const sprints = useMemo(
    () => unique(issues.flatMap((i) => sprintNames(i.sprint))),
    [issues]
  );
  const reasons = useMemo(
    () => unique(issues.map((i) => i.reason || "")),
    [issues]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = issues.filter((issue) => {
      if (state === "done" && !issue.isDone) return false;
      if (state === "open" && issue.isDone) return false;
      if (status !== "all" && issue.status !== status) return false;
      if (workType !== "all" && issue.workType !== workType) return false;
      if (!developerEffortColumns && assignee !== "all" && issue.assignee !== assignee) return false;
      if (sprint !== "all" && !sprintNames(issue.sprint).includes(sprint)) return false;
      if (reason !== "all" && (issue.reason || "") !== reason) return false;
      if (q) {
        const haystack = `${issue.key} ${issue.summary} ${developerEffortColumns ? "" : issue.assignee} ${issue.status}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (sort === "sp-desc") return [...result].sort((a, b) => b.storyPoints - a.storyPoints);
    if (sort === "sp-asc") return [...result].sort((a, b) => a.storyPoints - b.storyPoints);
    if (sort === "hrs-desc")
      return [...result].sort(
        (a, b) => (b.originalEstimateHours || 0) - (a.originalEstimateHours || 0)
      );
    if (sort === "hrs-asc")
      return [...result].sort(
        (a, b) => (a.originalEstimateHours || 0) - (b.originalEstimateHours || 0)
      );
    if (sort === "logged-desc")
      return [...result].sort(
        (a, b) => (b.loggedEffortHours || 0) - (a.loggedEffortHours || 0)
      );
    if (sort === "logged-asc")
      return [...result].sort(
        (a, b) => (a.loggedEffortHours || 0) - (b.loggedEffortHours || 0)
      );
    if (sort === "key") return [...result].sort((a, b) => a.key.localeCompare(b.key));
    return result;
  }, [issues, search, state, status, workType, assignee, sprint, reason, sort, developerEffortColumns]);

  const filteredSP = filtered.reduce((a, i) => a + (i.storyPoints || 0), 0);
  const filteredHours = Math.round(
    filtered.reduce((a, i) => a + (i.originalEstimateHours || 0), 0) * 10
  ) / 10;
  const totalAttributedSP = issues.reduce((sum, issue) => sum + (issue.attributedStoryPoints || 0), 0);
  const formatAttributedSP = (value: number) => value > 0
    ? (Number(value.toFixed(2)) === 0 ? "<0.01" : value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
    : "N/A";
  useEffect(() => {
    const viewport = tableViewportRef.current;
    const table = viewport?.firstElementChild;
    if (!viewport || !table) {
      setTableScrollWidth(0);
      return;
    }
    const measure = () => {
      setTableScrollWidth(
        viewport.scrollWidth > viewport.clientWidth + 1 ? viewport.scrollWidth : 0,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(table);
    return () => observer.disconnect();
  }, [filtered, hasDueDate, hasHours, hasReason, developerEffortColumns]);

  const syncPinnedScrollbar = () => {
    const viewport = tableViewportRef.current;
    const scrollbar = pinnedScrollbarRef.current;
    if (viewport && scrollbar && scrollbar.scrollLeft !== viewport.scrollLeft) {
      scrollbar.scrollLeft = viewport.scrollLeft;
    }
  };
  const syncTableFromPinnedScrollbar = () => {
    const viewport = tableViewportRef.current;
    const scrollbar = pinnedScrollbarRef.current;
    if (viewport && scrollbar && viewport.scrollLeft !== scrollbar.scrollLeft) {
      viewport.scrollLeft = scrollbar.scrollLeft;
    }
  };
  const hasFilters =
    search.trim() !== "" ||
    state !== "all" ||
    status !== "all" ||
    workType !== "all" ||
    assignee !== "all" ||
    sprint !== "all" ||
    reason !== "all" ||
    sort !== "default";

  const resetFilters = () => {
    setSearch("");
    setState("all");
    setStatus("all");
    setWorkType("all");
    setAssignee("all");
    setSprint("all");
    setReason("all");
    setSort("default");
  };

  const trend = detail.trend;
  const trendLevelUnit = trend ? (trend.unit === "pp" ? "%" : trend.unit) : "%";
  const trendGood =
    trend && trend.delta !== 0
      ? trend.better === "up"
        ? trend.delta > 0
        : trend.delta < 0
      : null;
  const target = detail.target;
  const targetCurrent = target?.current ?? trend?.current ?? 0;
  const targetMet =
    target &&
    (target.direction === "atLeast"
      ? targetCurrent >= target.value
      : targetCurrent <= target.value);
  const targetProgress = target
    ? target.direction === "atLeast"
      ? Math.min(100, target.value > 0 ? (targetCurrent / target.value) * 100 : 0)
      : targetCurrent > 0
      ? Math.min(100, (target.value / targetCurrent) * 100)
      : 100
    : 0;

  return (
    <DetailModal
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      wide
      bodyClassName={tableScrollWidth > 0 ? "min-h-0 flex-1 overflow-y-auto" : undefined}
      footer={tableScrollWidth > 0 ? (
        <div
          ref={pinnedScrollbarRef}
          className="modal-pinned-horizontal-scrollbar"
          role="region"
          aria-label="Scroll work items horizontally"
          onScroll={syncTableFromPinnedScrollbar}
        >
          <div style={{ width: tableScrollWidth, height: 1 }} />
        </div>
      ) : undefined}
    >
      {overview}
      <div className="px-5 py-4 border-b border-jira-border bg-jira-bg/40 space-y-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2 bg-white border border-jira-border rounded-lg p-3">
            <p className="text-[11px] uppercase tracking-wider font-bold text-jira-text-muted">
              What this means
            </p>
            <p className="text-sm text-jira-text mt-1.5 leading-snug">{detail.what}</p>
            {detail.formula && (
              <p className="text-xs text-jira-text-muted mt-2">
                <span className="font-semibold text-jira-text">Formula:</span> {detail.formula}
              </p>
            )}
            {detail.calculation && (
              <p className="text-xs text-jira-blue mt-1 font-medium">{detail.calculation}</p>
            )}
          </div>

          <div className="bg-white border border-jira-border rounded-lg p-3">
            <p className="text-[11px] uppercase tracking-wider font-bold text-jira-text-muted">
              Current vs previous
            </p>
            {trend ? (
              <>
                <p
                  className={`text-2xl font-bold mt-1 ${
                    trendGood === null
                      ? "text-jira-text-muted"
                      : trendGood
                      ? "text-jira-green"
                      : "text-jira-red"
                  }`}
                >
                  {trend.display ??
                    `${trend.delta > 0 ? "+" : ""}${trend.delta}${trend.unit}`}
                </p>
                <p className="text-xs text-jira-text-muted mt-1">
                  {trend.currentLabel}: {trend.current}
                  {trendLevelUnit} · {trend.previousLabel}: {trend.previous}
                  {trendLevelUnit}
                </p>
                <p className="text-[11px] text-jira-text-light mt-1">
                  {trend.display ? "" : `${UNIT_LABEL[trend.unit]} · `}
                  {trendGood === null
                    ? "unchanged"
                    : trendGood
                    ? "improving"
                    : "worsening"}
                </p>
              </>
            ) : (
              <p className="text-xs text-jira-text-muted mt-2">
                Not enough sprint history to compare yet.
              </p>
            )}
          </div>

          <div className="bg-white border border-jira-border rounded-lg p-3">
            <p className="text-[11px] uppercase tracking-wider font-bold text-jira-text-muted">
              Target
            </p>
            {target ? (
              <>
                <p className="text-sm font-bold text-jira-text mt-1">
                  {target.direction === "atLeast" ? "≥" : "≤"} {target.value}
                  {target.unit}
                  <span className="text-xs font-medium text-jira-text-muted ml-1">
                    {target.label}
                  </span>
                </p>
                <p className="text-xs text-jira-text-muted mt-1">
                  Now: {targetCurrent}
                  {target.unit}
                </p>
                <div className="w-full bg-jira-bg h-1.5 rounded-full overflow-hidden mt-2">
                  <div
                    className={`h-1.5 rounded-full ${targetMet ? "bg-jira-green" : "bg-jira-amber"}`}
                    style={{ width: `${targetProgress}%` }}
                  />
                </div>
                <p
                  className={`text-[11px] font-semibold mt-1 ${
                    targetMet ? "text-jira-green" : "text-jira-amber"
                  }`}
                >
                  {targetMet ? "On target" : "Outside target"}
                </p>
              </>
            ) : (
              <p className="text-xs text-jira-text-muted mt-2">
                No fixed target. Compare with the previous sprint and other pods.
              </p>
            )}
          </div>
        </div>

        {detail.howToCompare && (
          <p className="text-xs text-jira-text-muted leading-relaxed">
            <span className="font-semibold text-jira-text">How to compare: </span>
            {detail.howToCompare}
          </p>
        )}

        {(title === "Velocity" || title === "Avg. Sprint Velocity" || title === "Total Sprint Velocity") && detail.velocitySprintTable ? (
          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-jira-text-muted">
              Story points delivered by pod
            </p>
            {detail.velocitySprintTable.columns.length ? (
              <div className="overflow-x-auto rounded-lg border border-jira-border bg-white">
                <table className="w-full min-w-max text-left text-xs">
                  <thead className="bg-jira-bg text-[10px] uppercase tracking-wide text-jira-text-muted">
                    <tr>
                      <th className="sticky left-0 z-10 min-w-36 bg-jira-bg px-3 py-2 font-semibold">Pod</th>
                      {detail.velocitySprintTable.columns.map((column) => (
                        <th key={column.sprintKeys.join("|")} className="min-w-40 px-3 py-2 font-semibold normal-case">
                          {column.sprintName || column.sprintKeys[0]}
                          {column.timeline && (
                            <span className="mt-1 block whitespace-nowrap text-[10px] font-normal text-jira-text-light">
                              {column.timeline}
                            </span>
                          )}
                        </th>
                      ))}
                      <th className="min-w-32 px-3 py-2 font-semibold">Average SP / sprint</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-jira-border">
                    {detail.velocitySprintTable.rows.map((row) => (
                      <tr key={row.pod}>
                        <th className="sticky left-0 bg-white px-3 py-2 text-left font-semibold text-jira-text">{row.pod}</th>
                        {row.values.map((value, index) => (
                          <td key={`${row.pod}-${index}`} className="px-3 py-2 font-bold text-jira-text">{value ?? "—"}</td>
                        ))}
                        <td className="px-3 py-2 font-bold text-jira-blue">{row.average ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rounded-lg border border-jira-border bg-white px-3 py-4 text-xs text-jira-text-muted">
                No closed sprints are available in the selected filters.
              </p>
            )}
          </div>
        ) : detail.recent && detail.recent.length > 0 && (
          <div>
            <p className="text-[11px] uppercase tracking-wider font-bold text-jira-text-muted mb-1.5">
              Recent sprints
            </p>
            {title === "Velocity" ? (
              <div className="overflow-hidden rounded-lg border border-jira-border bg-white">
                <table className="w-full table-fixed text-left text-xs">
                  <thead className="bg-jira-bg text-[10px] uppercase tracking-wide text-jira-text-muted">
                    <tr>
                      <th className="w-2/5 px-3 py-2 font-semibold">Sprint</th>
                      <th className="w-1/4 px-3 py-2 font-semibold">Story points</th>
                      <th className="px-3 py-2 font-semibold">Completed work</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-jira-border">
                    {detail.recent.map((row) => (
                      <tr key={row.label}>
                        <td className="break-words px-3 py-2 font-medium text-jira-text">{row.label}</td>
                        <td className="px-3 py-2 font-bold text-jira-text">{row.value}</td>
                        <td className="break-words px-3 py-2 text-jira-text-muted">{row.detail || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {detail.recent.map((row) => (
                  <div
                    key={row.label}
                    className="rounded-lg border border-jira-border bg-white px-3 py-2"
                  >
                    <p className="truncate text-[11px] font-semibold text-jira-text-muted">
                      {row.label}
                    </p>
                    <p className="text-sm font-bold text-jira-text">{row.value}</p>
                    {row.detail && (
                      <p className="text-[11px] text-jira-text-light">{row.detail}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {detail.takeaways && detail.takeaways.length > 0 && (
          <ul className="list-disc pl-4 space-y-1 text-xs text-jira-text-muted">
            {detail.takeaways.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="px-5 py-3 border-b border-jira-border flex flex-wrap gap-x-4 gap-y-1 text-xs text-jira-text-muted">
        <span>
          <strong className="text-jira-text">{issues.length}</strong> work items
        </span>
        <span>
          <strong className="text-jira-text">{totalSP}</strong> SP
        </span>
        <span>
          <strong className="text-jira-green">{doneIssues.length}</strong> done
        </span>
        <span>
          <strong className="text-jira-blue">{issues.length - doneIssues.length}</strong> open
        </span>
        <span>
          <strong className="text-jira-text">{completion}%</strong> complete
        </span>
        <span>
          <strong className="text-jira-green">{doneSP}</strong> SP delivered
        </span>
        {developerEffortColumns ? (
          <>
            <span>
              <strong className="text-jira-green">{loggedHoursTotal}</strong> /{" "}
              <strong className="text-jira-text">{totalHours}</strong> hrs · Logged Effort / Original Estimate
            </span>
            <span><strong className="text-jira-blue">{formatAttributedSP(totalAttributedSP)}</strong> Attributed Story Points</span>
            {unestimatedCount > 0 && (
              <span>
                <strong className="text-jira-text">{unestimatedCount}</strong> items without estimate
              </span>
            )}
          </>
        ) : hasHours && (
          <>
            <span>
              <strong className="text-jira-text">{totalHours}</strong> hrs original
            </span>
            <span>
              <strong className="text-jira-green">{completedHours}</strong> hrs completed
            </span>
          </>
        )}
      </div>

      <div className="px-5 py-3 border-b border-jira-border bg-white space-y-2">
        <div className="flex flex-wrap gap-2 items-center">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={developerEffortColumns ? "Search key or summary…" : "Search key, summary, assignee…"}
            aria-label="Search work items"
            className="flex-1 min-w-[180px] text-xs border border-jira-border rounded-md px-2.5 py-1.5 focus:outline-none focus:border-jira-blue"
          />
          <select
            value={state}
            onChange={(e) => setState(e.target.value as StateFilter)}
            aria-label="Filter by completion"
            className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
          >
            <option value="all">All work</option>
            <option value="open">Open only</option>
            <option value="done">Done only</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter by status"
            className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
          >
            <option value="all">All statuses</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={workType}
            onChange={(e) => setWorkType(e.target.value)}
            aria-label="Filter by type"
            className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
          >
            <option value="all">All types</option>
            {workTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {!developerEffortColumns && (
            <select
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              aria-label="Filter by assignee"
              className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
            >
              <option value="all">All assignees</option>
              {assignees.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          )}
          <select
            value={sprint}
            onChange={(e) => setSprint(e.target.value)}
            aria-label="Filter by sprint"
            className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
          >
            <option value="all">All sprints</option>
            {sprints.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {hasReason && (
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="Filter by reason"
              className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
            >
              <option value="all">All reasons</option>
              {reasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOrder)}
            aria-label="Sort work items"
            className="text-xs border border-jira-border rounded-md px-2 py-1.5 bg-white focus:outline-none focus:border-jira-blue"
          >
            <option value="default">Sort order</option>
            <option value="sp-desc">SP high → low</option>
            <option value="sp-asc">SP low → high</option>
            {hasHours && <option value="hrs-desc">{developerEffortColumns ? "Estimate" : "Hours"} high → low</option>}
            {hasHours && <option value="hrs-asc">{developerEffortColumns ? "Estimate" : "Hours"} low → high</option>}
            {developerEffortColumns && <option value="logged-desc">Logged effort high → low</option>}
            {developerEffortColumns && <option value="logged-asc">Logged effort low → high</option>}
            <option value="key">Key A → Z</option>
          </select>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-semibold text-jira-blue hover:underline px-1"
            >
              Reset
            </button>
          )}
        </div>
        <p className="text-[11px] text-jira-text-muted">
          Showing <strong className="text-jira-text">{filtered.length}</strong> of {issues.length} items ·{" "}
          <strong className="text-jira-text">{filteredSP}</strong> SP
          {hasHours && (
            <>
              {" "}· <strong className="text-jira-text">{filteredHours}</strong> hrs
            </>
          )}
        </p>
      </div>

      <div
        ref={tableViewportRef}
        className="overflow-x-auto modal-hide-horizontal-scrollbar"
        onScroll={syncPinnedScrollbar}
      >
        <table className="w-full text-left text-sm">
          <thead className="bg-jira-bg text-jira-text-muted text-xs uppercase border-b border-jira-border font-semibold">
            <tr>
              <th className="px-4 py-2.5">Key</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5">Summary</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-center">SP</th>
              {developerEffortColumns && <th className="px-4 py-2.5 text-center">Original Estimate</th>}
              {developerEffortColumns && <th className="px-4 py-2.5 text-center">Logged Effort</th>}
              {developerEffortColumns && <th className="px-4 py-2.5 text-center whitespace-nowrap" title="This contributor’s share of completed parent-story points">Attributed SP</th>}
              {hasDueDate && <th className="px-4 py-2.5">Due Date</th>}
              {!developerEffortColumns && hasHours && <th className="px-4 py-2.5 text-center">Hours</th>}
              {!developerEffortColumns && <th className="px-4 py-2.5">Assignee</th>}
              <th className="px-4 py-2.5">Sprint</th>
              {hasReason && <th className="px-4 py-2.5">Reason</th>}
              {showSprintRemark && <th className="px-4 py-2.5">Remark</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-jira-border/60">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={7 + (developerEffortColumns ? 2 : 0) + (!developerEffortColumns && hasHours ? 1 : 0) + (hasReason ? 1 : 0) + (hasDueDate ? 1 : 0) + (showSprintRemark ? 1 : 0)}
                  className="px-5 py-10 text-center text-jira-text-muted"
                >
                  {hasFilters
                    ? "No work items match these filters."
                    : emptyText || "No work items for this selection."}
                </td>
              </tr>
            ) : (
              filtered.map((issue) => (
                <tr key={issue.key} className="hover:bg-jira-bg/30">
                  <td className="px-4 py-2.5 font-semibold text-xs whitespace-nowrap">
                    <JiraWorkLink issueKey={issue.key} jiraDomain={jiraDomain} />
                  </td>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">{issue.workType}</td>
                  <td className="px-4 py-2.5 text-xs text-jira-text">
                    <p className="line-clamp-1" title={issue.summary}>{issue.summary}</p>
                    <p className="text-[11px] text-jira-text-light mt-0.5" title={issue.podName}>{issue.podName}</p>
                  </td>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        issue.isDone
                          ? "bg-jira-green-bg text-jira-green"
                          : "bg-jira-blue-bg text-jira-blue"
                      }`}
                    >
                      {issue.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-center text-xs font-bold">{issue.storyPoints}</td>
                  {developerEffortColumns && (
                    <>
                      <td className="px-4 py-2.5 text-center text-xs whitespace-nowrap">
                        {issue.originalEstimateHours ?? 0} hrs
                      </td>
                      <td className="px-4 py-2.5 text-center text-xs whitespace-nowrap">
                        {issue.loggedEffortHours ?? 0} hrs
                      </td>
                      <td className="px-2 py-2.5 text-center text-xs tabular-nums whitespace-nowrap" title={issue.attributedStoryPoints == null ? "Story ownership does not allocate individual points; points are attributed through subtasks." : issue.attributedStoryPoints <= 0 ? "N/A: no positive estimate-based points from a completed parent story in the selected scope." : "This subtask’s estimate share multiplied by its completed parent story’s points."}>
                        {issue.attributedStoryPoints == null || issue.attributedStoryPoints <= 0 ? "N/A" : <>
                          <span className="font-semibold">{formatAttributedSP(issue.attributedStoryPoints)}</span>
                          {issue.attributedStoryPointCalculation && <span className="mt-0.5 block text-[9px] text-jira-text-muted" title="Subtask Original Estimate ÷ total story subtask Original Estimates × Story Points">
                            {issue.attributedStoryPointCalculation.subtaskEstimateHours.toLocaleString(undefined, { maximumFractionDigits: 3 })} ÷ {issue.attributedStoryPointCalculation.totalStoryEstimateHours.toLocaleString(undefined, { maximumFractionDigits: 3 })} × {issue.attributedStoryPointCalculation.storyPoints} SP
                          </span>}
                        </>}
                      </td>
                    </>
                  )}
                  {hasDueDate && (
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap text-jira-text-muted">
                      {issue.dueDate ? new Date(issue.dueDate).toLocaleDateString() : "—"}
                    </td>
                  )}
                  {!developerEffortColumns && hasHours && (
                    <td className="px-4 py-2.5 text-center text-xs whitespace-nowrap">
                      <span className="font-bold text-jira-text">
                        {issue.originalEstimateHours || 0} hrs
                      </span>
                      <span className="block text-[10px] text-jira-text-light">
                        {issue.isDone ? "completed" : "original estimate"}
                      </span>
                    </td>
                  )}
                  {!developerEffortColumns && <td className="px-4 py-2.5 text-xs whitespace-nowrap" title={issue.assignee}>{issue.assignee}</td>}
                  <td className="max-w-56 px-4 py-2.5 text-xs text-jira-text-muted">
                    <span className="block max-w-56 truncate" title={issue.sprint}>{issue.sprint}</span>
                  </td>
                  {hasReason && (
                    <td className="px-4 py-2.5 text-xs text-jira-text-muted" title={issue.reason || "—"}>
                      {issue.reason || "—"}
                    </td>
                  )}
                  {showSprintRemark && (
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-jira-text-muted"
                      title={issue.inferredSprintFrom?.join(", ")}>
                      {issue.inferredSprintFrom?.length ? "Inferred from links"
                        : !issue.sprint.trim() || issue.sprint === "Backlog" ? "No sprint" : "Jira sprint"}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </DetailModal>
  );
}
