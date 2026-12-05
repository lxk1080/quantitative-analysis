"use client";

import { useEffect, useRef, useState } from "react";

import { Toast } from "./dialogs";
import type { StockBar } from "../lib/types";

export type ChartStock = { code: string; name: string };
export type ChartMarker = {
  date: string;
  label: string;
  backgroundColor?: string;
  textColor?: string;
};

type ChartQuote = { price: number; changePercent: number | null };

type StockChartWindowProps = {
  stock: ChartStock | null;
  stocks: readonly ChartStock[];
  onSelect: (stock: ChartStock) => void;
  onClose: () => void;
  watchlist?: { username: string; ruleTitle: string; ruleSummary?: string };
  markers?: readonly ChartMarker[];
};

export function StockChartWindow({
  stock,
  stocks,
  onSelect,
  onClose,
  watchlist,
  markers = [],
}: StockChartWindowProps) {
  const [quote, setQuote] = useState<ChartQuote | null>(null);
  const changePercent = quote?.changePercent ?? null;
  const [industry, setIndustry] = useState<string | null>(null);
  const [industryReady, setIndustryReady] = useState(false);
  const [addMessage, setAddMessage] = useState("");
  const [addError, setAddError] = useState(false);
  const [adding, setAdding] = useState(false);
  const [position, setPosition] = useState({ x: 80, y: 80 });
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const url = stock ? `https://stockpage.10jqka.com.cn/${stock.code}/` : "";
  const f10Url = stock ? `https://basic.10jqka.com.cn/${stock.code}/` : "";
  const stockIndex = stock
    ? stocks.findIndex((row) => row.code === stock.code)
    : -1;

  useEffect(() => {
    setQuote(null);
    setIndustry(null);
    setIndustryReady(false);
    setAddMessage("");
  }, [stock?.code]);

  useEffect(() => {
    if (!addMessage) return;
    const timer = window.setTimeout(() => setAddMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [addMessage]);

  async function addToWatchlist() {
    if (!stock || !watchlist || adding) return;
    const { username, ruleTitle, ruleSummary } = watchlist;
    setAdding(true);
    try {
      const response = await fetch("/api/watchlists", {
        method: "POST",
        headers: { "content-type": "application/json", "x-quant-username": username },
        body: JSON.stringify({ stockCode: stock.code, ruleTitle, ruleSummary, industry }),
      });
      const data = await response.json() as { status?: string; error?: string };
      setAddError(!response.ok);
      setAddMessage(response.ok ? data.status === "exists" ? "今日已添加" : "已添加到今日自选" : data.error ?? "添加失败");
    } catch { setAddError(true); setAddMessage("添加失败，请重试"); }
    finally { setAdding(false); }
  }

  function beginDrag(event: React.PointerEvent<HTMLDivElement>) {
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: position.x,
      top: position.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function dragMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    setPosition({
      x: Math.max(12, drag.current.left + event.clientX - drag.current.x),
      y: Math.max(12, drag.current.top + event.clientY - drag.current.y),
    });
  }

  function endDrag() {
    drag.current = null;
  }

  return (
    <>
      {stock && (
        <section
          className="chart-window"
          style={{ left: position.x, top: position.y }}
        >
          <div
            className="chart-window-header"
            onPointerDown={beginDrag}
            onPointerMove={dragMove}
            onPointerUp={endDrag}
          >
            <div className="chart-stock-summary">
              <h2>
                {stock.name} · {stock.code}
              </h2>
              {quote && (
                <p
                  className={
                    changePercent !== null && changePercent > 0
                      ? "positive"
                      : changePercent !== null && changePercent < 0
                        ? "negative"
                        : "flat"
                  }
                >
                  {quote.price.toFixed(2)}{" "}
                  {changePercent === null
                    ? "—"
                    : `${changePercent < 0 ? "↓" : "↑"} ${changePercent > 0 ? "+" : ""}${changePercent.toFixed(2)}%`}
                </p>
              )}
            </div>
            <div
              className="chart-window-actions"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                className="open-external"
                onClick={() =>
                  window.open(f10Url, "_blank", "noopener,noreferrer")
                }
              >
                F10
              </button>
              <button
                className="open-external"
                onClick={() =>
                  window.open(url, "_blank", "noopener,noreferrer")
                }
              >
                同花顺打开
              </button>
              <button
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onClose}
              >
                关闭
              </button>
            </div>
          </div>
          <div className="chart-window-body">
            <LocalKline
              key={stock.code}
              code={stock.code}
              markers={markers}
              onQuote={setQuote}
              onIndustry={(value) => { setIndustry(value); setIndustryReady(true); }}
            />
            <div className="chart-navigation">
              <span className="chart-position" aria-label={`第 ${stockIndex + 1} 只，共 ${stocks.length} 只`}>
                {String(stockIndex + 1).padStart(2, "0")}/{String(stocks.length).padStart(2, "0")}
              </span>
              <button
                disabled={stockIndex <= 0}
                onClick={() => {
                  const previous = stocks[stockIndex - 1];
                  if (previous) {
                    onSelect(previous);
                  }
                }}
              >
                上一个
              </button>
              <button
                disabled={
                  stockIndex < 0 || stockIndex >= stocks.length - 1
                }
                onClick={() => {
                  const next = stocks[stockIndex + 1];
                  if (next) onSelect(next);
                }}
              >
                下一个
              </button>
              {watchlist && <button className="chart-add-button" onClick={addToWatchlist} disabled={adding || !industryReady}>添加</button>}
            </div>
          </div>
        </section>
      )}
      {addMessage && <Toast message={addMessage} kind={addError ? "error" : "success"} />}
    </>
  );
}

function LocalKline({
  code,
  markers,
  onQuote,
  onIndustry,
}: {
  code: string;
  markers: readonly ChartMarker[];
  onQuote: (quote: ChartQuote | null) => void;
  onIndustry: (industry: string | null) => void;
}) {
  const [bars, setBars] = useState<StockBar[] | null>(null);
  const [stockInfo, setStockInfo] = useState<
    | { reason: string | null; industry: string | null }
    | undefined
  >(undefined);
  const [viewport, setViewport] = useState({ start: 0, count: 90 });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef(viewport);
  const panRef = useRef<{ x: number; start: number } | null>(null);
  viewportRef.current = viewport;

  useEffect(() => {
    const controller = new AbortController();
    setBars(null);
    setSelectedDate(null);
    void fetch(`/api/stocks/${code}?days=90`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        const nextBars: StockBar[] = data?.bars ? [...data.bars].reverse() : [];
        if (data?.intradayBar) nextBars.push(data.intradayBar as StockBar);
        setBars(nextBars);
        setViewport({ start: 0, count: nextBars.length || 90 });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setBars([]);
      });
    return () => controller.abort();
  }, [code]);

  useEffect(() => {
    setStockInfo(undefined);
    let cancelled = false;
    void fetch(`/api/stocks/${code}/limit-up-reason`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled) return;
        onIndustry(data?.industry ?? null);
        setStockInfo({
          reason: data?.reason ?? null,
          industry: data?.industry ?? null,
        });
      })
      .catch(() => { if (!cancelled) { setStockInfo({ reason: null, industry: null }); onIndustry(null); } });
    return () => { cancelled = true; };
  }, [code]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !bars?.length) return;
    const zoomByWheel = (event: WheelEvent) => {
      event.preventDefault();
      const currentCount = Math.min(viewportRef.current.count, bars.length);
      const minimumCount = Math.min(15, bars.length);
      const nextCount = Math.max(
        minimumCount,
        Math.min(
          bars.length,
          Math.round(currentCount * (event.deltaY < 0 ? 0.8 : 1.25)),
        ),
      );
      if (nextCount === currentCount) return;
      setViewport({ start: bars.length - nextCount, count: nextCount });
    };
    svg.addEventListener("wheel", zoomByWheel, { passive: false });
    return () => svg.removeEventListener("wheel", zoomByWheel);
  }, [bars]);

  const totalBars = bars?.length ?? 0;
  const visibleCount = Math.min(viewport.count, totalBars);
  const visibleStart = Math.max(
    0,
    Math.min(viewport.start, totalBars - visibleCount),
  );
  const visibleBars = bars?.slice(visibleStart, visibleStart + visibleCount) ?? [];
  const selectedIndex = visibleBars.findIndex((bar) => bar.tradeDate === selectedDate);
  const quoteBar = visibleBars[selectedIndex] ?? bars?.at(-1);

  useEffect(() => {
    if (!quoteBar || quoteBar.rawClose === null) {
      onQuote(null);
      return;
    }
    const { rawClose, preClose } = quoteBar;
    onQuote({
      price: rawClose,
      changePercent: preClose !== null && preClose > 0
        ? (rawClose / preClose - 1) * 100
        : null,
    });
  }, [quoteBar, onQuote]);

  if (bars === null) return <p className="muted">正在加载本地日线数据…</p>;
  if (!bars.length) return <p className="muted">没有可用日线数据。</p>;

  const width = 740,
    height = 520,
    top = markers.length ? 74 : 48,
    chartBottom = 390,
    volumeTop = 415,
    volumeBottom = 495,
    step = width / visibleBars.length;
  const selectedX = (selectedIndex + 0.5) * step;
  const labelWidth = 190;
  const labelX = Math.max(2, Math.min(width - labelWidth - 2, selectedX - labelWidth / 2));
  const selectDate = (event: React.MouseEvent<SVGSVGElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    // 使用 SVG 坐标变换，兼容等比缩放产生的留白。
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (point.x < 0 || point.x > width || point.y < top || point.y > volumeBottom) return;
    const index = Math.min(visibleBars.length - 1, Math.floor(point.x / step));
    setSelectedDate(visibleBars[index].tradeDate);
  };
  const values = visibleBars.flatMap((bar) => [
    bar.lowQfq,
    bar.highQfq,
    bar.ma5 ?? bar.closeQfq,
    bar.ma10 ?? bar.closeQfq,
    bar.ma60 ?? bar.closeQfq,
    bar.dkx ?? bar.closeQfq,
  ]);
  const low = Math.min(...values),
    high = Math.max(...values),
    range = high - low || 1,
    y = (value: number) => top + ((high - value) / range) * (chartBottom - top);
  const maxVolume = Math.max(...visibleBars.map((bar) => bar.volume), 1);
  const latest = visibleBars.at(-1)!;
  const line = (key: keyof StockBar) => {
    let started = false;
    return visibleBars
      .map((bar, index) => {
        if (bar[key] === null) return "";
        const command = started ? "L" : "M";
        started = true;
        return `${command}${(index + 0.5) * step} ${y(Number(bar[key]))}`;
      })
      .join(" ");
  };

  const beginPan = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    panRef.current = { x: event.clientX, start: visibleStart };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const movePan = (event: React.PointerEvent<SVGSVGElement>) => {
    if (selectedDate !== null) selectDate(event);
    if (!panRef.current) return;
    const width = event.currentTarget.getBoundingClientRect().width;
    const offset = Math.round(
      ((panRef.current.x - event.clientX) / width) * visibleBars.length,
    );
    const nextStart = Math.max(
      0,
      Math.min(panRef.current.start + offset, bars.length - visibleBars.length),
    );
    setViewport({ start: nextStart, count: visibleBars.length });
  };
  const endPan = (event: React.PointerEvent<SVGSVGElement>) => {
    panRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <>
      <p className="limit-up-reason">
        {stockInfo === undefined
          ? "正在查询行业和最近涨停原因…"
          : `行业：${stockInfo.industry ?? "暂无"}　最近涨停原因：${stockInfo.reason ?? "暂无"}`}
      </p>
      <svg
      ref={svgRef}
      className="local-kline"
      style={selectedDate !== null ? { cursor: 'url("/cursors/small-crosshair.svg") 8 8, crosshair' } : undefined}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={beginPan}
      onPointerMove={movePan}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onDoubleClick={(event) => {
        if (selectedDate !== null) {
          setSelectedDate(null);
        } else {
          selectDate(event);
        }
      }}
    >
      <rect width={width} height={height} fill="#fff" />
      {[0, 0.25, 0.5, 0.75, 1].map((rate) => (
        <line
          key={rate}
          x1="0"
          x2={width}
          y1={top + rate * (chartBottom - top)}
          y2={top + rate * (chartBottom - top)}
          stroke="#e8eef5"
        />
      ))}
      {visibleBars.map((bar, index) => {
        const x = (index + 0.5) * step,
          up = bar.closeQfq >= bar.openQfq,
          limitRatio =
            code.startsWith("30") || code.startsWith("68")
              ? 0.2
              : code.startsWith("4") || code.startsWith("8")
                ? 0.3
                : 0.1,
          preCloseCents =
            bar.preClose === null ? null : Math.round(bar.preClose * 100),
          limitPriceCents =
            preCloseCents === null
              ? null
              : Math.round(preCloseCents * (1 + limitRatio)),
          limitUp =
            limitPriceCents !== null &&
            bar.rawClose !== null &&
            Math.round(bar.rawClose * 100) >= limitPriceCents,
          limitDownPriceCents =
            preCloseCents === null
              ? null
              : Math.round(preCloseCents * (1 - limitRatio)),
          limitDown =
            limitDownPriceCents !== null &&
            bar.rawClose !== null &&
            Math.round(bar.rawClose * 100) <= limitDownPriceCents,
          candleColor = limitUp
            ? "#8b5cf6"
            : limitDown
              ? "#000"
              : up
                ? "#ef3340"
                : "#16803c",
          bodyTop = y(Math.max(bar.openQfq, bar.closeQfq)),
          bodyHeight = Math.max(1, Math.abs(y(bar.openQfq) - y(bar.closeQfq)));
        return (
          <g key={bar.tradeDate}>
            <line
              x1={x}
              x2={x}
              y1={y(bar.highQfq)}
              y2={y(bar.lowQfq)}
              stroke={candleColor}
            />
            <rect
              x={x - step * 0.3}
              y={bodyTop}
              width={Math.max(1, step * 0.6)}
              height={bodyHeight}
              fill={up && !limitDown ? "#fff" : candleColor}
              stroke={candleColor}
            />
            <rect
              x={x - step * 0.3}
              y={
                volumeBottom -
                (bar.volume / maxVolume) * (volumeBottom - volumeTop)
              }
              width={Math.max(1, step * 0.6)}
              height={(bar.volume / maxVolume) * (volumeBottom - volumeTop)}
              fill={candleColor}
            />
          </g>
        );
      })}
      <path d={line("ma5")} fill="none" stroke="#f59e0b" strokeWidth="1.5" />
      <path d={line("ma10")} fill="none" stroke="#a855f7" strokeWidth="1.5" />
      <path d={line("ma60")} fill="none" stroke="#2563eb" strokeWidth="1.5" />
      <path d={line("dkx")} fill="none" stroke="#000" strokeWidth="1.5" />
      <text x="8" y="28" fill="#f59e0b" fontSize="20">
        MA5 {latest.ma5?.toFixed(2) ?? "-"}
      </text>
      <text x="143" y="28" fill="#a855f7" fontSize="20">
        MA10 {latest.ma10?.toFixed(2) ?? "-"}
      </text>
      <text x="278" y="28" fill="#2563eb" fontSize="20">
        MA60 {latest.ma60?.toFixed(2) ?? "-"}
      </text>
      <text x="413" y="28" fill="#000" fontSize="20">
        DKX {latest.dkx?.toFixed(2) ?? "-"}
      </text>
      {markers.map(({ date, label, backgroundColor = "var(--navy)", textColor = "#fff" }) => {
        const index = visibleBars.findIndex((bar) => bar.tradeDate === date);
        if (index < 0) return null;
        const x = (index + 0.5) * step;
        const tipY = y(visibleBars[index].highQfq) - 8;
        const boxWidth = Math.max(36, Array.from(label).length * 16 + 14);
        const boxLeft = Math.min(Math.max(1, x - boxWidth / 2), width - boxWidth - 1);
        const boxHeight = 22;
        const stemHeight = 12;
        const boxBottom = tipY - stemHeight;
        const boxTop = boxBottom - boxHeight;
        return (
          <g key={`${date}-${label}`}>
            <title>{label} · {date}</title>
            <line x1={x} y1={boxBottom - 1} x2={x} y2={tipY} stroke={backgroundColor} strokeWidth={1.5} />
            <rect x={boxLeft} y={boxTop} width={boxWidth} height={boxHeight} rx={4} fill={backgroundColor} />
            <text
              x={boxLeft + boxWidth / 2}
              y={boxTop + boxHeight / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fill={textColor}
              fontSize={15}
            >
              {label}
            </text>
          </g>
        );
      })}
      {selectedIndex >= 0 && selectedDate && (
        <g pointerEvents="none">
          <line
            x1={selectedX} x2={selectedX}
            y1={top} y2={volumeBottom}
            stroke="#333" strokeDasharray="5 5"
          />
          <text x={labelX + labelWidth / 2} y={514} textAnchor="middle" fill="#000" fontSize={16}>
            {selectedDate} {new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: "UTC" }).format(new Date(`${selectedDate}T00:00:00Z`))}
          </text>
        </g>
      )}
      </svg>
    </>
  );
}
