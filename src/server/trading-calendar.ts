import "server-only";

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const calendarPath = path.join(process.cwd(), "caches", "trading-calendar.json");
const run = promisify(execFile);
const shanghaiDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

async function readTradingDays(): Promise<string[]> {
  try {
    const { tradeDates } = JSON.parse(await readFile(calendarPath, "utf8"));
    return Array.isArray(tradeDates) ? tradeDates : [];
  } catch {
    return [];
  }
}

export async function getTradingCalendarStatus() {
  const today = shanghaiDate.format(new Date());
  const dates = await readTradingDays();
  const futureDays = dates.filter((day) => day > today).length;
  return { latestDate: dates.at(-1) ?? null, needsRefresh: futureDays <= 5 };
}

export async function isSnapshotTradingDay(now = new Date()) {
  const today = shanghaiDate.format(now);
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  return weekday !== 0 && weekday !== 6 && (await readTradingDays()).includes(today);
}

let refreshInFlight: Promise<unknown> | null = null;

export async function refreshTradingCalendar() {
  refreshInFlight ??= run(process.env.PYTHON_BIN ?? "python", [
    "-B", "-m", "quant_worker.cli", "refresh-trading-calendar",
  ], { timeout: 20_000, windowsHide: true }).finally(() => {
    refreshInFlight = null;
  });
  await refreshInFlight;
  return getTradingCalendarStatus();
}
