export type SummaryMode = "append" | "replace";

export type AisleSignReading = {
  aisle_label: string | null;
  entries: string[];
};

/** Split a What's here note into distinct lines. Commas and new lines both count. */
export function splitSummaryEntries(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/\n+|[,;]|(?:\s+\/\s+)/)) {
    const cleaned = part.replace(/^[-*•]\s*/, "").replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function joinSummaryEntries(entries: string[]): string {
  return splitSummaryEntries(entries.join("\n")).join("\n");
}

/** Add appends new lines. Replace swaps the note for the new lines. */
export function applySummaryEntries(
  current: string,
  incoming: string[],
  mode: SummaryMode
): string {
  const next = splitSummaryEntries(incoming.join("\n"));
  if (mode === "replace") return next.join("\n");
  return splitSummaryEntries([current, ...next].join("\n")).join("\n");
}

/** "Aisle 5" and "5" both become the zone label "5". */
export function normalizeAisleLabel(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const stripped = value
    .trim()
    .replace(/^aisles?\s+/i, "")
    .replace(/[.#]+$/g, "")
    .trim();
  return stripped || null;
}

export function normalizeAisleSignReading(payload: unknown): AisleSignReading {
  const parsed =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const aisle_label = normalizeAisleLabel(
    typeof parsed.aisle_number === "string" ? parsed.aisle_number : null
  );
  const rawEntries = Array.isArray(parsed.entries)
    ? parsed.entries.filter((item): item is string => typeof item === "string")
    : [];
  const aisleKey = aisle_label?.toLowerCase() ?? "";
  const entries = splitSummaryEntries(rawEntries.join("\n")).filter((entry) => {
    const key = entry.toLowerCase();
    if (!aisleKey) return true;
    if (key === aisleKey) return false;
    if (key === `aisle ${aisleKey}`) return false;
    return true;
  });
  return { aisle_label, entries };
}
