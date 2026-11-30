/** Aisle 2 before aisle 10. Names without numbers stay in alphabetical order. */
export function compareZones(
  a: { zone_type: string; zone_label: string },
  b: { zone_type: string; zone_label: string }
): number {
  const type = a.zone_type.localeCompare(b.zone_type, undefined, {
    numeric: true,
    sensitivity: "base",
  });
  if (type !== 0) return type;
  return a.zone_label.localeCompare(b.zone_label, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}
