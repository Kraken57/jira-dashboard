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
  if (sprints.length === 1) return { sprint: sprints[0], subtaskKeys: subtasks.map((subtask) => subtask.key) };
}
