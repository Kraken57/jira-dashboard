/**
 * Restore the real local /api/jira route if an interrupted Forge build left
 * the static stub in place. Runs before `pnpm dev` and `pnpm build`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROUTE = join(process.cwd(), "src", "app", "api", "jira", "route.ts");
const BACKUP = `${ROUTE}.localhost.bak`;
const STUB_MARKER = "Static stub for the Forge build";

const isLocalRawRoute = (source) =>
  !source.includes(STUB_MARKER) && source.includes("getRawFeed") &&
  /searchParams\.get\(["']raw["']\)/.test(source);

const routeSource = existsSync(ROUTE) ? readFileSync(ROUTE, "utf8") : "";
if (isLocalRawRoute(routeSource)) process.exit(0);

// Restore only missing files and generated stubs. Leave user edits intact.
if (!routeSource || routeSource.includes(STUB_MARKER)) {
  if (existsSync(BACKUP) && isLocalRawRoute(readFileSync(BACKUP, "utf8"))) {
    rmSync(ROUTE, { force: true });
    renameSync(BACKUP, ROUTE);
    console.log("[ensure-local-route] Restored /api/jira from the build backup");
    process.exit(0);
  }

  try {
    const fromHead = execFileSync(
      "git",
      ["show", "HEAD:src/app/api/jira/route.ts"],
      { encoding: "utf8" }
    );
    if (isLocalRawRoute(fromHead)) {
      writeFileSync(ROUTE, fromHead, "utf8");
      console.log("[ensure-local-route] Restored /api/jira from git HEAD");
      process.exit(0);
    }
  } catch {
    // A checkout without the current route needs the matching source file.
  }
}

console.error(
  "[ensure-local-route] /api/jira is missing the local raw-feed handler. " +
  "Update src/app/api/jira/route.ts from the same revision as the dashboard, then retry."
);
process.exit(1);
