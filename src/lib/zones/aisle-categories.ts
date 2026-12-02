import { splitSummaryEntries } from "./summary-lines";
import { compareZones } from "./zone-order";

export type AisleCategoryLine = {
  where: string;
  categories: string;
};

const MAX_LINES = 150;
const MAX_CATEGORY_CHARS = 500;

/** Shopper-facing place name, e.g. "Aisle 30" or "Frozen foods section". */
export function formatZoneWhere(zoneType: string, zoneLabel: string): string {
  const label = zoneLabel.trim();
  const type = zoneType.trim().toLowerCase();
  if (!label) return type || "unknown area";
  if (/^aisle\b/i.test(label)) return label;
  if (type === "aisle") return `Aisle ${label}`;
  if (type === "section") return `${label} section`;
  if (type === "shelf") return `${label} shelf`;
  if (type === "shop" || type === "facility") return label;
  return `${type} ${label}`.trim();
}

/**
 * Published What's here lines, aisle number order.
 * Blank aisles are left out so the model does not invent a list for them.
 */
export function buildAisleCategoryLines(
  zones: Array<{
    zone_type: string;
    zone_label: string;
    zone_description: string | null;
  }>
): { lines: AisleCategoryLine[]; truncated: boolean } {
  const sorted = [...zones].sort(compareZones);
  const lines: AisleCategoryLine[] = [];
  let truncated = false;
  for (const zone of sorted) {
    const entries = splitSummaryEntries(zone.zone_description || "");
    if (entries.length === 0) continue;
    if (lines.length >= MAX_LINES) {
      truncated = true;
      break;
    }
    let categories = entries.join(", ");
    if (categories.length > MAX_CATEGORY_CHARS) {
      categories = categories.slice(0, MAX_CATEGORY_CHARS).trim();
      truncated = true;
    }
    lines.push({
      where: formatZoneWhere(zone.zone_type, zone.zone_label),
      categories,
    });
  }
  return { lines, truncated };
}
