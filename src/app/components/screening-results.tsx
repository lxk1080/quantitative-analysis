"use client";

import { useId, useState } from "react";

import { StockChartWindow, type ChartStock } from "./stock-chart-window";
import type { ScreeningResult } from "../lib/types";

export function ScreeningResults({ result, username, ruleTitle, ruleSummary }: {
  result: ScreeningResult;
  username: string;
  ruleTitle: string;
  ruleSummary?: string;
}) {
  const [stock, setStock] = useState<ChartStock | null>(null);
  const [use10jqka, setUse10jqka] = useState(false);
  const modeHelpId = useId();
  const conditionFields = result.conditionFields ?? [];
  const selectedRow = result.results.find((row) => row.stockCode === stock?.code);
  const markers = conditionFields.flatMap(({ key, label, chartMarker, chartMarkerStyle }) => {
    const date = selectedRow?.conditionValues?.[key];
    return chartMarker && date ? [{ date, label, ...chartMarkerStyle }] : [];
  });

  return (
    <>
      <section className="panel">
        <div className="result-panel-header">
          <h2>筛选结果</h2>
          <div className="result-actions">
            <label className="chart-source-toggle">
              <input
                type="checkbox"
                checked={use10jqka}
                onChange={(event) => setUse10jqka(event.target.checked)}
              />
              使用同花顺 K 线
            </label>
            <button
              onClick={() =>
                window.location.assign(
                  `/api/screening-runs/${result.run.id}/export`,
                )
              }
            >
              导出 EBK
            </button>
          </div>
        </div>
        <div className="screening-summary">
          <span className="screening-summary-tag screening-mode">
            模式：{result.run.mode === "post_close" ? "盘后" : "盘中"}
            <span className="screening-mode-help">
              <button type="button" aria-label="筛选模式说明" aria-describedby={modeHelpId}>
                <span aria-hidden="true" />
              </button>
              <span id={modeHelpId} className="screening-mode-tooltip" role="tooltip">
                <span><strong>盘中</strong>　交易日 09:15 至 16:00 前，或 16:00 起当天的正式日线尚未同步时，使用历史日线和 AKShare 当天快照。快照最新价作为当天的临时收盘价。</span>
                <span><strong>盘后</strong>　交易日 09:15 前、16:00 起且当天正式日线已同步，或休市及日历尚未确认开市时，使用数据库里已有的正式日线。</span>
                <span>15:00 收盘后仍可能显示「盘中」。「数据截至」是正式日线的最新日期，盘中快照的拉取时间会单独显示。</span>
              </span>
            </span>
          </span>
          <span className="screening-summary-tag">数据截至：{result.run.dataAsOf}</span>
          {result.run.mode !== "post_close" && (
            <span className="screening-summary-tag">盘中快照拉取时间：{result.snapshotCapturedAt
              ? new Intl.DateTimeFormat("zh-CN", {
                  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
                  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
                }).format(new Date(result.snapshotCapturedAt))
              : "暂无当天快照"}</span>
          )}
          <span className="screening-summary-tag">
            命中 {result.run.matchedCount} 只，不可用 {result.run.unavailableCount} 只
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>代码</th>
              <th>名称</th>
              <th>状态</th>
              <th>当前价（前复权）</th>
              {conditionFields.map(({ key, label }) => <th key={key}>{label}</th>)}
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {result.results.map((row) => {
              const detail = formatDetail(row.detail);
              return (
                <tr key={row.stockCode}>
                  <td>{row.stockCode}</td>
                  <td>
                    <button
                      className="stock-link"
                      onClick={() => {
                        if (use10jqka) {
                          window.open(
                            `https://stockpage.10jqka.com.cn/${row.stockCode}/`,
                            "_blank",
                            "noopener,noreferrer",
                          );
                          return;
                        }
                        setStock({ code: row.stockCode, name: row.name });
                      }}
                    >
                      {row.name}
                    </button>
                  </td>
                  <td>
                    <span className={`badge ${row.status}`}>{row.status}</span>
                  </td>
                  <td>{row.currentPrice?.toFixed(2) ?? "-"}</td>
                  {conditionFields.map(({ key }) => (
                    <td key={key}>{row.conditionValues?.[key] ?? "—"}</td>
                  ))}
                  <td title={detail}>{shortDetail(detail)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {Boolean(result.unavailableStocks?.length) && (
        <details className="unavailable-results" key={result.run.id}>
          <summary>
            <span className="unavailable-chevron" aria-hidden="true" />
            不可用股票（{result.run.unavailableCount} 只）
          </summary>
          <section className="panel">
            <table>
              <thead>
                <tr><th>代码</th><th>名称</th><th>不可用原因</th></tr>
              </thead>
              <tbody>
                {result.unavailableStocks?.map((row) => (
                  <tr key={row.stockCode}>
                    <td>{row.stockCode}</td>
                    <td>{row.name}</td>
                    <td>{formatUnavailableReason(row.detail, result.run.mode)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </details>
      )}
      <StockChartWindow
        stock={stock}
        stocks={result.results.map(({ stockCode, name }) => ({ code: stockCode, name }))}
        onSelect={setStock}
        onClose={() => setStock(null)}
        watchlist={{ username, ruleTitle, ruleSummary }}
        markers={markers}
      />
    </>
  );
}

function formatDetail(detail: string): string {
  try {
    const data = JSON.parse(detail) as {
      reason?: string;
      conditions?: Array<{ message: string }>;
    };
    return (
      data.reason ??
      data.conditions?.map((item) => item.message).join("；") ??
      "-"
    );
  } catch {
    return "-";
  }
}

function shortDetail(detail: string) {
  return detail.length > 18 ? `${detail.slice(0, 18)}...` : detail;
}

function formatUnavailableReason(detail: string, mode: string): string {
  try {
    const data = JSON.parse(detail) as {
      reason?: string;
      conditions?: Array<{ status: string; message: string }>;
    };
    if (mode === "post_close" && data.reason === "指标或实时前复权价格不可用") {
      return "有效历史日线不足（至少需要 2 根）";
    }
    const reasons = data.conditions
      ?.filter((item) => item.status === "unavailable")
      .map((item) => item.message);
    return data.reason || reasons?.join("；") || "未记录具体原因";
  } catch {
    return "未记录具体原因";
  }
}
