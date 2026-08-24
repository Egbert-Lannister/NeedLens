type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Map an internal slug to a public i18n label; fall back to spaced words. */
export function friendlyLabel(
  t: Translate,
  prefix: string,
  value: string | null | undefined
): string {
  if (!value) return "";
  const key = `${prefix}.${value}`;
  const labeled = t(key);
  if (labeled !== key) return labeled;
  return value.replaceAll("_", " ");
}

export function relevanceBand(
  score: number | null | undefined
): "high" | "medium" | "low" | "unknown" {
  if (score == null || Number.isNaN(Number(score))) return "unknown";
  if (score >= 0.7) return "high";
  if (score >= 0.4) return "medium";
  return "low";
}

export function formatMvpPriorities(mvp: unknown): Array<{ title: string; items: string[] }> {
  if (mvp == null) return [];
  if (Array.isArray(mvp)) {
    return [
      {
        title: "",
        items: mvp.map((item) =>
          typeof item === "string" ? item : JSON.stringify(item)
        ),
      },
    ];
  }
  if (typeof mvp === "object") {
    return Object.entries(mvp as Record<string, unknown>).map(([key, value]) => ({
      title: key.replaceAll("_", " "),
      items: Array.isArray(value)
        ? value.map((item) =>
            typeof item === "string" ? item : JSON.stringify(item)
          )
        : [typeof value === "string" ? value : JSON.stringify(value)],
    }));
  }
  return [{ title: "", items: [String(mvp)] }];
}
