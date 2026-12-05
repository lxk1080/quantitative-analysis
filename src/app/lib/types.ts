export type Status = {
  ready: boolean;
  totalSecurities: number;
  securities: number;
  dailyBars: number;
  latestTradeDate: string | null;
  pendingJobs: number;
  defaultRuleId: string | null;
};

export type Job = {
  status: "queued" | "running" | "succeeded" | "failed";
  progressCurrent: number;
  progressTotal: number;
  summary?: string | null;
  error?: string | null;
};

export type Preset = { id: string; title: string; description: string };

export type CandleDirection = "阴" | "阳" | "平";

export type CustomConfig = {
  excludeSt: boolean;
  excludeStar: boolean;
  excludeBj: boolean;
  limitUp: boolean;
  limitDays: number;
  limitStreak: boolean;
  limitStreakDaysAgo: number;
  limitStreakMinimum: number;
  todayCandle: boolean;
  todayCandleDirection: CandleDirection;
  klineMa: boolean;
  klineDays: number;
  maDays: number;
  closeDkx: boolean;
  closeDkxDays: number;
  rank: boolean;
  rankTop: number;
  dailyRange: boolean;
  dailyRangeDays: number;
  dailyRangeLower: number;
  dailyRangeUpper: number;
  interval: boolean;
  intervalDays: number;
  intervalMaximum: number;
  highConsolidation: boolean;
  consolidationBars: number;
  consolidationMinGain: number;
  consolidationMaxGain: number;
  consolidationMinSidewaysBars: number;
  consolidationMaxUp: number;
  consolidationMaxDown: number;
  volumeRatio: boolean;
  volumeRatioDays: number;
  volumeRatioMinimum: number;
  deviation: boolean;
  deviationLower: number;
  deviationDaysAgo: number;
  deviationUpper: number;
};

export type RuleChoice = {
  id: string;
  title: string;
  description: string;
  category: "preset" | "custom";
  config?: CustomConfig;
};

export type ScreeningConditionField = {
  key: string;
  label: string;
  chartMarker?: boolean;
  chartMarkerStyle?: { backgroundColor: string; textColor?: string };
};

export type ScreeningResult = {
  snapshotCapturedAt?: string | null;
  conditionFields?: ScreeningConditionField[];
  unavailableStocks?: Array<{ stockCode: string; name: string; detail: string }>;
  run: {
    id: string;
    matchedCount: number;
    unavailableCount: number;
    dataAsOf: string;
    mode: string;
  };
  results: Array<{
    stockCode: string;
    name: string;
    status: string;
    currentPrice: number | null;
    detail: string;
    conditionValues?: Record<string, string>;
  }>;
};

export type StockBar = {
  tradeDate: string;
  openQfq: number;
  highQfq: number;
  lowQfq: number;
  closeQfq: number;
  rawClose: number | null;
  preClose: number | null;
  volume: number;
  ma5: number | null;
  ma10: number | null;
  ma60: number | null;
  dkx: number | null;
};
