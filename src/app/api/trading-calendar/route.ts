import { NextResponse } from "next/server";

import { getTradingCalendarStatus, refreshTradingCalendar } from "@/server/trading-calendar";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(await getTradingCalendarStatus(), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST() {
  try {
    return NextResponse.json(await refreshTradingCalendar());
  } catch {
    return NextResponse.json({ error: "交易日历更新失败，请稍后重试" }, { status: 502 });
  }
}
