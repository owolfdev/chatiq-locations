export type ZoneNumberQuery = {
  type: "aisle" | "section" | "shelf" | null;
  number: string;
};

function clean(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bareNumber(value: string): string {
  return value.replace(/^0+(\d)/, "$1");
}

/** "what's on aisle 05" and "5" both mean aisle number 5. "aisle 15" does not. */
export function parseZoneNumberQuery(query: string): ZoneNumberQuery | null {
  let text = clean(query);
  const prefixes = [
    /^what do you have(?: in| on)?\s+/,
    /^tell me what(?:s| is)?(?: on| in)?\s+/,
    /^whats(?: on| in)\s+/,
    /^what is(?: on| in)\s+/,
    /^what are(?: on| in)\s+/,
    /^where(?:s| is| are)?\s+/,
    /^show me\s+/,
    /^list\s+/,
  ];
  for (const prefix of prefixes) text = text.replace(prefix, "");
  text = text.replace(/^(?:the|a|an)\s+/, "").trim();
  const match = text.match(/^(aisle|isle|section|shelf)?\s*0*(\d+[a-z]?)$/);
  if (!match) return null;
  const kind = match[1] === "isle" ? "aisle" : match[1];
  return {
    type: (kind as ZoneNumberQuery["type"]) || null,
    number: bareNumber(match[2]),
  };
}

/** Label "Aisle 05" is number 5. "15" is not 5. */
export function zoneLabelNumber(zoneLabel: string): string | null {
  const label = clean(zoneLabel).replace(/^(?:aisle|isle|section|shelf)\s+/, "");
  const match = label.match(/^0*(\d+[a-z]?)$/);
  if (!match) return null;
  return bareNumber(match[1]);
}
