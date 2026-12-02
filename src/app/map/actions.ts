"use server";

import { normalizeIngestText } from "@/lib/ingest/normalize-text";
import { guardPlace, guardZone } from "@/lib/auth/mapper-place-guard";
import { getMapperSessionSecret } from "@/lib/auth/mapper-session";
import {
  processMapperPhotosCore,
  type ProcessPhotosResult,
} from "@/lib/vision/process-mapper-photos";
import {
  clearZoneItems,
  deleteZone,
  ensureActiveLayout,
  getPlace,
  listZoneItems,
  updatePlace,
  listZonesForPlace,
  publishZone,
  removeZoneItem,
  renameZone,
  setZoneItems,
  setZoneLocation,
  upsertZone,
  type ZoneItemInput,
  type ZoneItemRow,
  type ZoneListRow,
  type ZoneLocation,
} from "@/lib/supabase/store";

export type { ProcessPhotosResult };

export type ApplyTextResult =
  | {
      ok: true;
      zone: {
        id: string;
        zone_type: string;
        zone_label: string;
      };
      items_added: number;
      published: boolean;
      normalized: ReturnType<typeof normalizeIngestText>;
      zones: ZoneListRow[];
    }
  | { ok: false; error: string };

async function loadPlaceTeam(place_id: string) {
  const place = await getPlace(place_id);
  const layout = await ensureActiveLayout({
    team_id: place.team_id,
    place_id: place.id,
  });
  return { place, layout_version_id: layout.id };
}

export async function refreshMapperZones(place_id: string): Promise<{
  ok: true;
  zones: ZoneListRow[];
  layout_version_id: string | null;
} | { ok: false; error: string }> {
  try {
    const denied = await guardPlace(place_id);
    if (denied) return { ok: false, error: denied };
    const { layout_version_id, zones } = await listZonesForPlace(place_id);
    return { ok: true, zones, layout_version_id };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Failed to list zones",
    };
  }
}

export async function fetchZoneInventory(zone_id: string): Promise<{
  ok: true;
  items: ZoneItemRow[];
} | { ok: false; error: string }> {
  try {
    const denied = await guardZone(zone_id);
    if (denied) return { ok: false, error: denied };
    const items = await listZoneItems(zone_id);
    return { ok: true, items };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Failed to load items",
    };
  }
}

export async function applyMapperText(input: {
  place_id: string;
  text: string;
  sticky_zone_type?: string | null;
  sticky_zone_label?: string | null;
  /** append (default) or replace all items in the target zone */
  mode?: "append" | "replace";
  publish?: boolean;
}): Promise<ApplyTextResult> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const normalized = normalizeIngestText({
      text: input.text,
      sticky_zone_type: input.sticky_zone_type,
      sticky_zone_label: input.sticky_zone_label,
    });
    if ("error" in normalized) {
      return { ok: false, error: normalized.error };
    }

    const { place, layout_version_id } = await loadPlaceTeam(input.place_id);

    const zone = await upsertZone({
      team_id: place.team_id,
      layout_version_id,
      zone_type: normalized.zone_type,
      zone_label: normalized.zone_label,
      ...(normalized.layout_note ? { placement_note: normalized.layout_note } : {}),
    });

    const mode = input.mode === "replace" ? "replace" : "append";
    const items_added = normalized.items.length;
    if (mode === "replace" || items_added > 0) {
      const items: ZoneItemInput[] = normalized.items.map((name) => ({
        canonical_name: name,
        raw_label: name,
      }));
      await setZoneItems({
        team_id: place.team_id,
        zone_id: zone.id,
        items,
        mode,
      });
    }

    let published = false;
    if (
      input.publish !== false &&
      (mode === "replace" || normalized.items.length > 0 || normalized.layout_note)
    ) {
      await publishZone({ team_id: place.team_id, zone_id: zone.id });
      published = true;
    }

    const { zones } = await listZonesForPlace(input.place_id);
    return {
      ok: true,
      zone: {
        id: zone.id,
        zone_type: zone.zone_type,
        zone_label: zone.zone_label,
      },
      items_added,
      published,
      normalized,
      zones,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Ingest failed",
    };
  }
}

export async function addMapperItem(input: {
  place_id: string;
  zone_id: string;
  item_name: string;
  publish?: boolean;
}): Promise<
  | { ok: true; item_count: number; zones: ZoneListRow[] }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const name = input.item_name.trim();
    if (!name) return { ok: false, error: "Item name required" };
    const place = await getPlace(input.place_id);
    const result = await setZoneItems({
      team_id: place.team_id,
      zone_id: input.zone_id,
      items: [{ canonical_name: name, raw_label: name }],
      mode: "append",
    });
    if (input.publish !== false) {
      await publishZone({ team_id: place.team_id, zone_id: input.zone_id });
    }
    const { zones } = await listZonesForPlace(input.place_id);
    return { ok: true, item_count: result.item_count, zones };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Add item failed",
    };
  }
}

export async function removeMapperItem(input: {
  place_id: string;
  zone_id: string;
  item_id: string;
  publish?: boolean;
}): Promise<
  | { ok: true; item_count: number; zones: ZoneListRow[]; items: ZoneItemRow[] }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const place = await getPlace(input.place_id);
    const result = await removeZoneItem({
      team_id: place.team_id,
      zone_id: input.zone_id,
      item_id: input.item_id,
    });
    if (input.publish !== false) {
      await publishZone({ team_id: place.team_id, zone_id: input.zone_id });
    }
    const [{ zones }, items] = await Promise.all([
      listZonesForPlace(input.place_id),
      listZoneItems(input.zone_id),
    ]);
    return { ok: true, item_count: result.item_count, zones, items };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Remove item failed",
    };
  }
}

export async function clearMapperZoneItems(input: {
  place_id: string;
  zone_id: string;
  publish?: boolean;
}): Promise<
  | { ok: true; item_count: number; zones: ZoneListRow[] }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const place = await getPlace(input.place_id);
    const result = await clearZoneItems({
      team_id: place.team_id,
      zone_id: input.zone_id,
    });
    if (input.publish !== false) {
      await publishZone({ team_id: place.team_id, zone_id: input.zone_id });
    }
    const { zones } = await listZonesForPlace(input.place_id);
    return { ok: true, item_count: result.item_count, zones };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Clear zone failed",
    };
  }
}

/** Place details. Empty strings clear optional fields. */
export async function saveMapperPlace(input: {
  place_id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  website?: string | null;
  contact?: string | null;
  notes?: string | null;
  category?: string | null;
}): Promise<
  | {
      ok: true;
      place: {
        id: string;
        name: string;
        address: string | null;
        phone: string | null;
        website: string | null;
        contact: string | null;
        notes: string | null;
        category: string | null;
      };
    }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const name = input.name.trim();
    if (!name) return { ok: false, error: "Enter a place name" };
    const place = await updatePlace({
      place_id: input.place_id,
      name,
      address: input.address ?? "",
      phone: input.phone ?? "",
      website: input.website ?? "",
      contact: input.contact ?? "",
      notes: input.notes ?? "",
      category: input.category ?? "",
    });
    return {
      ok: true,
      place: {
        id: place.id,
        name: place.name,
        address: place.address,
        phone: place.phone,
        website: place.website,
        contact: place.contact,
        notes: place.notes,
        category: place.category,
      },
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Save place failed",
    };
  }
}

/** Create or ensure a zone exists (empty OK) so it can be loaded as active. */
export async function saveMapperZone(input: {
  place_id: string;
  zone_type: string;
  zone_label: string;
  /** Short inventory line, e.g. "beer, craft beer". Empty clears it. */
  zone_description?: string | null;
  /** Directions for finding this area. Empty clears them. */
  near_landmark?: string | null;
  /** Floor or other short place phrase. Empty clears it. */
  placement_note?: string | null;
  /** Directory group, such as Clothing. Empty clears it. */
  category?: string | null;
  /** Another place this zone opens. Empty clears it. */
  linked_place_id?: string | null;
  /** demo: keyword for the linked place. Empty clears it. */
  launch_keyword?: string | null;
  /** Captured while standing in the zone. Omit to leave a stored pin unchanged. */
  location?: ZoneLocation | null;
}): Promise<
  | {
      ok: true;
      zone: { id: string; zone_type: string; zone_label: string };
      zones: ZoneListRow[];
    }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const { place, layout_version_id } = await loadPlaceTeam(input.place_id);
    const zone = await upsertZone({
      team_id: place.team_id,
      layout_version_id,
      zone_type: input.zone_type,
      zone_label: input.zone_label,
      zone_description: input.zone_description ?? "",
      near_landmark: input.near_landmark ?? "",
      placement_note: input.placement_note ?? "",
      category: input.category ?? "",
      linked_place_id: input.linked_place_id ?? "",
      launch_keyword: input.launch_keyword ?? "",
      location: input.location,
    });
    await publishZone({ team_id: place.team_id, zone_id: zone.id });
    const { zones } = await listZonesForPlace(input.place_id);
    return {
      ok: true,
      zone: {
        id: zone.id,
        zone_type: zone.zone_type,
        zone_label: zone.zone_label,
      },
      zones,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Save zone failed",
    };
  }
}

/** Write the phone's current fix onto an existing zone. Does not use a later publish location. */
export async function captureMapperZoneLocation(input: {
  place_id: string;
  zone_id: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
}): Promise<
  | { ok: true; zones: ZoneListRow[] }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const zoneDenied = await guardZone(input.zone_id);
    if (zoneDenied) return { ok: false, error: zoneDenied };
    if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) {
      return { ok: false, error: "No GPS fix to capture" };
    }
    const place = await getPlace(input.place_id);
    const zone = await setZoneLocation({
      team_id: place.team_id,
      zone_id: input.zone_id,
      location: {
        latitude: input.latitude,
        longitude: input.longitude,
        accuracy_m: input.accuracy_m,
      },
    });
    await publishZone({ team_id: place.team_id, zone_id: zone.id });
    const { zones } = await listZonesForPlace(input.place_id);
    return { ok: true, zones };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not save the location",
    };
  }
}

export async function renameMapperZone(input: {
  place_id: string;
  zone_id: string;
  zone_type: string;
  zone_label: string;
}): Promise<
  | {
      ok: true;
      zone: { id: string; zone_type: string; zone_label: string };
      zones: ZoneListRow[];
    }
  | { ok: false; error: string }
> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const place = await getPlace(input.place_id);
    const zone = await renameZone({
      team_id: place.team_id,
      zone_id: input.zone_id,
      zone_type: input.zone_type,
      zone_label: input.zone_label,
    });
    // Keep published title in sync when possible
    try {
      await publishZone({ team_id: place.team_id, zone_id: zone.id });
    } catch {
      // empty zones may not publish — rename still succeeded
    }
    const { zones } = await listZonesForPlace(input.place_id);
    return {
      ok: true,
      zone: {
        id: zone.id,
        zone_type: zone.zone_type,
        zone_label: zone.zone_label,
      },
      zones,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Rename zone failed",
    };
  }
}

export async function deleteMapperZone(input: {
  place_id: string;
  zone_id: string;
}): Promise<{ ok: true; zones: ZoneListRow[] } | { ok: false; error: string }> {
  try {
    const denied = await guardPlace(input.place_id);
    if (denied) return { ok: false, error: denied };
    const place = await getPlace(input.place_id);
    await deleteZone({ team_id: place.team_id, zone_id: input.zone_id });
    const { zones } = await listZonesForPlace(input.place_id);
    return { ok: true, zones };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Delete zone failed",
    };
  }
}

/** @deprecated Prefer POST /api/map/process-photos (longer timeout + smaller payloads). */
export async function processMapperPhotos(
  formData: FormData
): Promise<ProcessPhotosResult> {
  const placeId = String(formData.get("place_id") || "").trim();
  if (getMapperSessionSecret()) {
    if (!placeId) return { ok: false, error: "Sign in required" };
    const denied = await guardPlace(placeId);
    if (denied) return { ok: false, error: denied };
  }
  return processMapperPhotosCore(formData);
}
