import type { ScreeningConditionField, ScreeningResult } from "@/app/lib/types";

const fieldDefinitions: Array<ScreeningConditionField & { conditionType: string }> = [
  {
    conditionType: "high_consolidation",
    key: "split_date",
    label: "分界点",
    chartMarker: true,
    chartMarkerStyle: { backgroundColor: "#F2C94C", textColor: "#14213d" },
  },
];

type ResultCondition = {
  condition: { type: string };
  values: Record<string, unknown>;
};

function parseJson<T>(value: string | undefined): T | null {
  try {
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

export function getConditionFields(payload: string | undefined, rows: ScreeningResult["results"]) {
  const configured = parseJson<{ definition?: { conditions?: Array<{ type: string }> } }>(payload);
  const evaluated = rows.map((row) => parseJson<{ conditions?: ResultCondition[] }>(row.detail)?.conditions ?? []);
  const types = new Set(
    configured?.definition?.conditions?.map(({ type }) => type)
    ?? evaluated.flatMap((items) => items.map(({ condition }) => condition.type)),
  );
  const active = fieldDefinitions.filter(({ conditionType }) => types.has(conditionType));
  return {
    conditionFields: active.map(({ key, label, chartMarker, chartMarkerStyle }) => ({
      key, label, chartMarker, chartMarkerStyle,
    })),
    results: active.length ? rows.map((row, index) => {
      const conditionValues: Record<string, string> = {};
      for (const { conditionType, key } of active) {
        const value = evaluated[index].find(({ condition }) => condition.type === conditionType)?.values?.[key];
        if (typeof value === "string") conditionValues[key] = value;
      }
      return { ...row, conditionValues };
    }) : rows,
  };
}
