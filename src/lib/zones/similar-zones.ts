import { splitSummaryEntries } from "./summary-lines";

type NamedZone = {
  id: string;
  zone_type: string;
  zone_label: string;
};

/** "Aisle 09" and "9" share a key when the type is aisle. */
export function zoneMatchKey(zoneType: string, zoneLabel: string): string {
  const type = zoneType.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  let label = zoneLabel.trim().toLowerCase();
  if (type) {
    label = label.replace(new RegExp(`^${type}s?\\s+`, "i"), "");
  }
  label = label
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b0+(\d+)\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return `${type} ${label}`.trim();
}

function numbersIn(key: string): string[] {
  return key.match(/\d+/g) || [];
}

function sameNumbers(a: string, b: string): boolean {
  const left = numbersIn(a);
  const right = numbersIn(b);
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function levenshtein(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + cost
      );
    }
  }
  return rows[a.length][b.length];
}

/** Close names of the same kind, excluding the zone already being edited. */
export function findSimilarZones<T extends NamedZone>(
  zones: T[],
  zoneType: string,
  zoneLabel: string,
  exceptId?: string | null
): T[] {
  const key = zoneMatchKey(zoneType, zoneLabel);
  if (!key) return [];
  const scored: { zone: T; score: number }[] = [];
  for (const zone of zones) {
    if (exceptId && zone.id === exceptId) continue;
    const other = zoneMatchKey(zone.zone_type, zone.zone_label);
    if (!other || !sameNumbers(key, other)) continue;
    if (key === other) {
      scored.push({ zone, score: 0 });
      continue;
    }
    const [shorter, longer] =
      key.length <= other.length ? [key, other] : [other, key];
    if (longer.startsWith(`${shorter} `)) {
      scored.push({ zone, score: 1 });
      continue;
    }
    if (key.length >= 8 && other.length >= 8 && levenshtein(key, other) <= 1) {
      scored.push({ zone, score: 2 });
    }
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.zone.zone_label.localeCompare(b.zone.zone_label)
  );
  return scored.slice(0, 3).map((row) => row.zone);
}

export function mergeZoneContent(
  existing: { zone_description: string | null; near_landmark: string | null },
  incoming: { description: string; note: string }
): { description: string; note: string } {
  return {
    description: splitSummaryEntries(
      [existing.zone_description || "", incoming.description].join("\n")
    ).join("\n"),
    note: mergeNote(existing.near_landmark, incoming.note),
  };
}

function mergeNote(existing: string | null, incoming: string): string {
  const current = (existing || "").trim();
  const next = incoming.trim();
  if (!current) return next;
  if (!next) return current;
  if (current.toLowerCase() === next.toLowerCase()) return current;
  if (current.toLowerCase().includes(next.toLowerCase())) return current;
  if (next.toLowerCase().includes(current.toLowerCase())) return next;
  return `${current}\n${next}`;
}
