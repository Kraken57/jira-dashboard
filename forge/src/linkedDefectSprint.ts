interface SprintWorkItem {
  key: string;
  workType: string;
  sprints: string[];
}

export function linkedWorkKeys(fields: Record<string, unknown>): string[] {
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const children = Array.isArray(fields.subtasks) ? fields.subtasks : [];
  const candidates = [...children, ...links.flatMap((link) => [link?.inwardIssue, link?.outwardIssue])];
  return [...new Set<string>(candidates.map((item) => item?.key)
    .filter((key): key is string => typeof key === "string" && /^[A-Z][A-Z0-9_]*-\d+$/i.test(key)))];
}

export function inferDefectSprint(
  defect: SprintWorkItem,
  linkedKeys: string[],
  issuesByKey: ReadonlyMap<string, SprintWorkItem>,
  sprintMeta: Readonly<Record<string, { startDate?: string; endDate?: string }>>,
): { sprint: string; subtaskKeys: string[] } | undefined {
  if (defect.sprints.length || !/^(bug|defect)$/i.test(defect.workType)) return;
  const subtasks: SprintWorkItem[] = [];
  for (const key of linkedKeys) {
    const issue = issuesByKey.get(key);
    // Inaccessible linked work could contain a conflicting sprint.
    if (!issue) return;
    if (/^sub[ -]?task$/i.test(issue.workType) && issue.sprints.length) subtasks.push(issue);
  }
  const sprints = [...new Set(subtasks.flatMap((subtask) => subtask.sprints))];
  if (!sprints.length) return;
  let sprint = sprints[0];
  if (sprints.length > 1) {
    const dated = sprints.map((name) => ({
      name,
      start: Date.parse(sprintMeta[name]?.startDate ?? ""),
      end: Date.parse(sprintMeta[name]?.endDate ?? ""),
    }));
    if (dated.every(({ start }) => Number.isFinite(start))) {
      dated.sort((a, b) => b.start - a.start || (b.end || 0) - (a.end || 0));
      if (dated[0].start !== dated[1].start ||
          (Number.isFinite(dated[0].end) && Number.isFinite(dated[1].end) && dated[0].end > dated[1].end)) {
        sprint = dated[0].name;
      } else {
        return;
      }
    } else {
      // With incomplete dates, compare numbered sprints only within one named series.
      const numbered = sprints.map((name) => name.match(/^(.*?(?:sprint|iteration|iter|[-_ ]s)[\s#._-]*)(\d+)$/i));
      const series = numbered[0]?.[1].trim().toLowerCase();
      if (!series || numbered.some((match) => match?.[1].trim().toLowerCase() !== series)) return;
      const ranked = sprints.map((name, i) => ({ name, number: Number(numbered[i]?.[2]) }))
        .sort((a, b) => b.number - a.number);
      if (ranked[0].number === ranked[1].number) return;
      sprint = ranked[0].name;
    }
  }
  return { sprint, subtaskKeys: subtasks.filter((subtask) => subtask.sprints.includes(sprint)).map((subtask) => subtask.key) };
}
