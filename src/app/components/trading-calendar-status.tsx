"use client";

import { useCallback, useEffect, useState } from "react";

type CalendarStatus = { latestDate: string | null; needsRefresh: boolean };

export function TradingCalendarStatus() {
  const [latestDate, setLatestDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const update = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/trading-calendar", { method: "POST", signal });
      if (!response.ok) throw new Error("Calendar refresh failed");
      const status = (await response.json()) as CalendarStatus;
      if (!signal?.aborted) setLatestDate(status.latestDate);
    } catch {
      if (!signal?.aborted) setError("交易日历更新失败，可手动重试");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function checkCalendar() {
      try {
        const response = await fetch("/api/trading-calendar", { cache: "no-store", signal });
        if (!response.ok) throw new Error("Calendar status failed");
        const status = (await response.json()) as CalendarStatus;
        if (signal.aborted) return;
        setLatestDate(status.latestDate);
        if (status.needsRefresh) await update(signal);
      } catch {
        if (!signal.aborted) setError("交易日历读取失败，可手动更新");
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    }
    void checkCalendar();
    return () => controller.abort();
  }, [update]);

  return (
    <div className="trading-calendar-status">
      <span aria-live="polite">交易日历至：{latestDate ?? "—"}</span>
      <button type="button" disabled={busy} onClick={() => void update()}>
        {busy ? "更新中…" : "更新"}
      </button>
      {error && <span role="status">{error}</span>}
    </div>
  );
}
