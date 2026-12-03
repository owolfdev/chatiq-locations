import { formatZoneWhere } from "./aisle-categories";
import { splitSummaryEntries } from "./summary-lines";
import { compareZones } from "./zone-order";

export type DirectoryZone = {
  zone_type: string;
  zone_label: string;
  zone_description: string | null;
  category: string | null;
  placement_note: string | null;
  launch_keyword: string | null;
};

/** demo:gourmet, visit:gourmet, and "gourmet" all become gourmet. exit is reserved. */
export function normalizeLaunchKeyword(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") return null;
  const keyword = value
    .trim()
    .toLowerCase()
    .replace(/^(?:demo|visit|shop):/, "");
  if (!keyword || keyword === "exit") return null;
  if (!/^[a-z0-9_-]+$/.test(keyword)) return null;
  return keyword;
}

export type VisitablePlace = {
  name: string;
  keyword: string;
};

/** Shops a shopper can be offered. The directory text itself stays free of the command. */
export function listVisitablePlaces(
  zones: readonly DirectoryZone[]
): VisitablePlace[] {
  const places: VisitablePlace[] = [];
  const seen = new Set<string>();
  for (const zone of [...zones].sort(compareZones)) {
    const keyword = normalizeLaunchKeyword(zone.launch_keyword);
    if (!keyword || seen.has(keyword)) continue;
    seen.add(keyword);
    places.push({
      name: formatZoneWhere(zone.zone_type, zone.zone_label),
      keyword,
    });
  }
  return places;
}

function directoryLine(zone: DirectoryZone): string {
  const parts = [formatZoneWhere(zone.zone_type, zone.zone_label)];
  const here = splitSummaryEntries(zone.zone_description || "").join(", ");
  if (here) parts.push(here);
  const place = zone.placement_note?.trim() || "";
  if (place) parts.push(place);
  return parts.join(" - ");
}

/**
 * Flat when no zone has a category. Grouped when any zone does.
 * Launch keywords stay off this text. listVisitablePlaces carries them.
 */
export function formatPlaceDirectory(zones: readonly DirectoryZone[]): string {
  const rows = [...zones].sort(compareZones);
  if (rows.length === 0) return "";
  const grouped = rows.some((zone) => Boolean(zone.category?.trim()));
  if (!grouped) return rows.map(directoryLine).join("\n");

  const groups = new Map<string, DirectoryZone[]>();
  for (const zone of rows) {
    const name = zone.category?.trim() || "Other";
    const list = groups.get(name) ?? [];
    list.push(zone);
    groups.set(name, list);
  }
  const names = [...groups.keys()].sort((a, b) => {
    if (a === "Other") return 1;
    if (b === "Other") return -1;
    return a.localeCompare(b, undefined, { sensitivity: "base" });
  });
  return names
    .map((name) => {
      const lines = (groups.get(name) ?? []).map(directoryLine);
      return `${name}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}
