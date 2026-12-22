"use client";

import { useRef, useState } from "react";
import type { RawFeedPayload } from "@/lib/jira/types";

import type { PowerPointPi } from "@/lib/reports/powerPointMetrics";

interface DownloadReportButtonProps {
  feed: RawFeedPayload | null;
  disabled?: boolean;
  zephyrLoading?: boolean;
}

export function DownloadReportButton({ feed, disabled = false, zephyrLoading = false }: DownloadReportButtonProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<"Excel" | "PowerPoint" | null>(null);
  const [pis, setPis] = useState<PowerPointPi[]>([3]);
  const [error, setError] = useState("");

  const download = async (format: "Excel" | "PowerPoint") => {
    if (!feed || !pis.length || busy || disabled) return;
    if (format === "PowerPoint" && zephyrLoading) return;
    setBusy(format);
    setError("");
    try {
      const selection = [...pis].sort();
      const saved = format === "Excel"
        ? await (await import("@/lib/reports/downloadExcel")).downloadExcelReport(feed, selection)
        : await (await import("@/lib/reports/downloadPowerPoint")).downloadPowerPointReport(feed, selection);
      if (!saved) {
        setError("One or more selected PIs have no reportable sprints. PI 4 requires closed sprints.");
        return;
      }
      dialog.current?.close();
    } catch (cause) {
      console.error(`[REPORT_EXPORT] ${format} download failed`, cause);
      setError(`The ${format} report could not be created. Please try again.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => {
          setError("");
          dialog.current?.showModal();
        }}
        disabled={!feed || disabled || Boolean(busy)}
        aria-haspopup="dialog"
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-jira-blue bg-jira-blue px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-55"
      >
        <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
          <path d="M10 2.5v9m0 0 3.5-3.5M10 11.5 6.5 8M3 13.5v2A1.5 1.5 0 0 0 4.5 17h11a1.5 1.5 0 0 0 1.5-1.5v-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Download Report
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="download-report-title"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) {
            event.currentTarget.close();
          }
        }}
        onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-jira-border bg-white p-5 text-jira-text shadow-xl backdrop:bg-black/40"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="download-report-title" className="text-lg font-bold">Download Report</h2>
          <button type="button" aria-label="Close" disabled={Boolean(busy)} onClick={() => dialog.current?.close()}
            className="rounded px-2 py-1 text-jira-text-muted hover:bg-slate-100 disabled:opacity-50">×</button>
        </div>
        <fieldset disabled={Boolean(busy)} className="mb-4 grid gap-2">
          <legend className="mb-2 text-sm font-semibold">Program increments</legend>
          {([3, 4] as const).map((pi) => (
            <label key={pi} className="flex cursor-pointer items-center gap-2 rounded-lg border border-jira-border px-3 py-2 text-sm">
              <input type="checkbox" checked={pis.includes(pi)} className="accent-jira-blue"
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setPis((current) => checked ? [...current, pi] : current.filter((value) => value !== pi));
                  setError("");
                }} />
              PI {pi}{pi === 4 ? " · Closed sprints" : ""}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-2">
          {([
            ["Excel", "One workbook for the selected PIs · .xlsx"],
            ["PowerPoint", zephyrLoading ? "Loading Zephyr test data…" : "One deck for the selected PIs · .pptx"],
          ] as const).map(([format, description]) => (
            <button key={format} type="button" onClick={() => void download(format)}
              disabled={!feed || !pis.length || disabled || Boolean(busy) || (format === "PowerPoint" && zephyrLoading)}
              className="rounded-lg border border-jira-border px-4 py-3 text-left hover:border-jira-blue hover:bg-jira-blue-bg disabled:opacity-50">
              <span className="block font-semibold">{format}</span>
              <span className="block text-sm text-jira-text-muted">{description}</span>
            </button>
          ))}
        </div>
        {busy && <p role="status" className="mt-3 text-sm text-jira-text-muted">Preparing {busy}…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      </dialog>
    </div>
  );
}
