import { buildAisleCategoryLines } from "../zones/aisle-categories";
import { canSearchFromPlace, placesInGroup } from "../groups/access";
import {
  formatPlaceDirectory,
  listVisitablePlaces,
  normalizeLaunchKeyword,
} from "../zones/directory";
import { compareZones } from "../zones/zone-order";
import { parseZoneNumberQuery, zoneLabelNumber } from "../zones/zone-query";

import { createLocationsAdminClient } from "./admin";
import { readableStoreError } from "./errors";
import { LOCATIONS_PROMOTIONS_BUCKET, LOCATIONS_TABLES } from "./tables";

export class LocationsStoreError extends Error {
  constructor(
    message: string,
    public code: string
  ) {
    super(readableStoreError(message));
    this.name = "LocationsStoreError";
  }
}

function client() {
  const supabase = createLocationsAdminClient();
  if (!supabase) {
    throw new LocationsStoreError(
      "Supabase not configured",
      "SUPABASE_NOT_CONFIGURED"
    );
  }
  return supabase;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t.length > 0 ? t : null;
}

export type PlaceRow = {
  id: string;
  team_id: string;
  group_id: string | null;
  primary_bot_id: string | null;
  name: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  contact: string | null;
  notes: string | null;
  category: string | null;
  is_active: boolean;
};

const PLACE_COLUMNS =
  "id, team_id, group_id, primary_bot_id, name, address, phone, website, contact, notes, category, is_active";

export type LocationGroupRow = {
  id: string;
  team_id: string;
  name: string;
};

export async function listLocationGroups(team_id: string): Promise<LocationGroupRow[]> {
  const { data, error } = await client()
    .from(LOCATIONS_TABLES.groups)
    .select("id, team_id, name")
    .eq("team_id", team_id)
    .order("name");
  if (error) throw new LocationsStoreError(error.message, "GROUPS_LIST_FAILED");
  return (data || []) as LocationGroupRow[];
}

export async function createLocationGroup(input: {
  team_id: string;
  name: string;
}): Promise<LocationGroupRow> {
  const name = input.name.trim();
  if (!name || name.length > 120) {
    throw new LocationsStoreError("Group name must be 1–120 characters", "INVALID_REQUEST");
  }
  const { data, error } = await client()
    .from(LOCATIONS_TABLES.groups)
    .insert({ team_id: input.team_id, name })
    .select("id, team_id, name")
    .single();
  if (error || !data) {
    throw new LocationsStoreError(error?.message || "Could not create group", "GROUP_CREATE_FAILED");
  }
  return data as LocationGroupRow;
}

export async function assignPlaceToGroup(input: {
  team_id: string;
  place_id: string;
  group_id: string | null;
}): Promise<PlaceRow> {
  if (input.group_id) {
    const { data: group, error: groupError } = await client()
      .from(LOCATIONS_TABLES.groups)
      .select("id")
      .eq("id", input.group_id)
      .eq("team_id", input.team_id)
      .maybeSingle();
    if (groupError || !group) {
      throw new LocationsStoreError("Group is not on this team", "FORBIDDEN");
    }
  }
  const { data, error } = await client()
    .from(LOCATIONS_TABLES.places)
    .update({ group_id: input.group_id, updated_at: new Date().toISOString() })
    .eq("id", input.place_id)
    .eq("team_id", input.team_id)
    .select(PLACE_COLUMNS)
    .maybeSingle();
  if (error) throw new LocationsStoreError(error.message, "GROUP_ASSIGN_FAILED");
  if (!data) throw new LocationsStoreError("Place is not on this team", "FORBIDDEN");
  return data as PlaceRow;
}

const ZONE_COLUMNS =
  "id, team_id, place_id, layout_version_id, zone_type, zone_label, zone_description, near_landmark, placement_note, category, linked_place_id, launch_keyword, latitude, longitude, location_accuracy_m, is_active";

export type ZoneLocation = {
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
};

export type ZoneRow = {
  id: string;
  team_id: string;
  place_id: string;
  layout_version_id: string;
  zone_type: string;
  zone_label: string;
  zone_description: string | null;
  near_landmark: string | null;
  placement_note: string | null;
  category: string | null;
  linked_place_id: string | null;
  launch_keyword: string | null;
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  is_active: boolean;
};

export type ZoneItemInput = {
  canonical_name: string;
  raw_label?: string | null;
  brand?: string | null;
  variant?: string | null;
  size_text?: string | null;
  category_labels?: string[] | null;
  shelf_hint?: string | null;
};

export async function createPlace(input: {
  team_id: string;
  name: string;
  address?: string | null;
  primary_bot_id?: string | null;
  bot_ids?: string[];
}): Promise<PlaceRow> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .insert({
      team_id: input.team_id,
      name: input.name.trim(),
      address: input.address?.trim() || null,
      primary_bot_id: input.primary_bot_id || null,
    })
    .select(
      PLACE_COLUMNS
    )
    .single();

  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to create place",
      "PLACE_CREATE_FAILED"
    );
  }

  const botIds = new Set<string>();
  if (input.primary_bot_id) botIds.add(input.primary_bot_id);
  for (const id of input.bot_ids || []) {
    const s = asString(id);
    if (s) botIds.add(s);
  }

  if (botIds.size > 0) {
    const rows = [...botIds].map((bot_id) => ({
      place_id: data.id as string,
      bot_id,
    }));
    const { error: linkError } = await supabase
      .from(LOCATIONS_TABLES.placeBots)
      .upsert(rows);
    if (linkError) {
      throw new LocationsStoreError(
        linkError.message,
        "PLACE_BOT_LINK_FAILED"
      );
    }
  }

  // Ensure an active layout so zones can be added immediately.
  await ensureActiveLayout({
    team_id: input.team_id,
    place_id: data.id as string,
  });

  return data as PlaceRow;
}

export async function updatePlace(input: {
  place_id: string;
  name?: string;
  address?: string | null;
  phone?: string | null;
  website?: string | null;
  contact?: string | null;
  notes?: string | null;
  category?: string | null;
  is_active?: boolean;
  bot_ids?: string[];
}): Promise<PlaceRow> {
  const supabase = client();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.address !== undefined) patch.address = input.address?.trim() || null;
  if (input.phone !== undefined) patch.phone = input.phone?.trim() || null;
  if (input.website !== undefined) patch.website = input.website?.trim() || null;
  if (input.contact !== undefined) patch.contact = input.contact?.trim() || null;
  if (input.notes !== undefined) patch.notes = input.notes?.trim() || null;
  if (input.category !== undefined) patch.category = input.category?.trim() || null;
  if (input.is_active !== undefined) patch.is_active = input.is_active;

  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .update(patch)
    .eq("id", input.place_id)
    .select(
      PLACE_COLUMNS
    )
    .maybeSingle();

  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_UPDATE_FAILED");
  }
  if (!data) {
    throw new LocationsStoreError("Place not found", "PLACE_NOT_FOUND");
  }

  if (input.bot_ids) {
    await supabase
      .from(LOCATIONS_TABLES.placeBots)
      .delete()
      .eq("place_id", input.place_id);
    const rows = input.bot_ids
      .map((id) => asString(id))
      .filter((id): id is string => Boolean(id))
      .map((bot_id) => ({ place_id: input.place_id, bot_id }));
    if (rows.length > 0) {
      const { error: linkError } = await supabase
        .from(LOCATIONS_TABLES.placeBots)
        .insert(rows);
      if (linkError) {
        throw new LocationsStoreError(
          linkError.message,
          "PLACE_BOT_LINK_FAILED"
        );
      }
    }
  }

  return data as PlaceRow;
}

export type PlaceLogo = {
  image_url: string | null;
  image_path: string | null;
};

function readPlaceLogo(metadata: unknown): PlaceLogo {
  const record =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : {};
  const imageUrl = typeof record.logo_url === "string" ? record.logo_url.trim() : "";
  const imagePath = typeof record.logo_path === "string" ? record.logo_path.trim() : "";
  return {
    image_url: imageUrl || null,
    image_path: imagePath || null,
  };
}

export async function getPlaceLogo(place_id: string): Promise<PlaceLogo> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select("metadata")
    .eq("id", place_id)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_GET_FAILED");
  }
  if (!data) {
    throw new LocationsStoreError("Place not found", "PLACE_NOT_FOUND");
  }
  return readPlaceLogo(data.metadata);
}

/** Store logo for promotion branding. Empty values clear it. Other metadata is kept. */
export async function setPlaceLogo(input: {
  place_id: string;
  image_url?: string | null;
  image_path?: string | null;
}): Promise<PlaceLogo> {
  const supabase = client();
  const { data: existing, error: readError } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select("metadata")
    .eq("id", input.place_id)
    .maybeSingle();
  if (readError) {
    throw new LocationsStoreError(readError.message, "PLACE_GET_FAILED");
  }
  if (!existing) {
    throw new LocationsStoreError("Place not found", "PLACE_NOT_FOUND");
  }
  const metadata =
    existing.metadata &&
    typeof existing.metadata === "object" &&
    !Array.isArray(existing.metadata)
      ? { ...(existing.metadata as Record<string, unknown>) }
      : {};
  const previous = readPlaceLogo(metadata);
  const imageUrl = input.image_url?.trim() || null;
  const imagePath = input.image_path?.trim() || null;
  if (imageUrl) metadata.logo_url = imageUrl;
  else delete metadata.logo_url;
  if (imagePath) metadata.logo_path = imagePath;
  else delete metadata.logo_path;

  const { error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .update({ metadata, updated_at: new Date().toISOString() })
    .eq("id", input.place_id);
  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_UPDATE_FAILED");
  }
  if (previous.image_path && previous.image_path !== imagePath) {
    await supabase.storage.from(LOCATIONS_PROMOTIONS_BUCKET).remove([previous.image_path]);
  }
  return { image_url: imageUrl, image_path: imagePath };
}

/** All active places for a team (operator control plane). */
export async function listPlacesForTeam(input: {
  team_id: string;
}): Promise<PlaceRow[]> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select(PLACE_COLUMNS)
    .eq("team_id", input.team_id)
    .eq("is_active", true)
    .order("name");
  if (error) {
    throw new LocationsStoreError(error.message, "PLACES_LIST_FAILED");
  }
  return (data || []) as PlaceRow[];
}

/**
 * One bot ↔ one place: clear this bot from all team places, then bind to place_id
 * (or unbind when place_id is null).
 */
export async function bindBotToPlace(input: {
  team_id: string;
  bot_id: string;
  place_id: string | null;
}): Promise<{ place: PlaceRow | null; places: PlaceRow[] }> {
  const supabase = client();
  const bot_id = input.bot_id.trim();
  const team_id = input.team_id.trim();
  if (!bot_id || !team_id) {
    throw new LocationsStoreError(
      "team_id and bot_id required",
      "INVALID_REQUEST"
    );
  }

  if (input.place_id) {
    const place = await getPlace(input.place_id);
    if (place.team_id !== team_id) {
      throw new LocationsStoreError("Place team mismatch", "FORBIDDEN");
    }
    if (!place.is_active) {
      throw new LocationsStoreError("Place is inactive", "PLACE_INACTIVE");
    }
  }

  // Drop place_bots links for this bot
  await supabase.from(LOCATIONS_TABLES.placeBots).delete().eq("bot_id", bot_id);

  // Clear primary on any team place that pointed at this bot
  await supabase
    .from(LOCATIONS_TABLES.places)
    .update({
      primary_bot_id: null,
      updated_at: new Date().toISOString(),
    })
    .eq("team_id", team_id)
    .eq("primary_bot_id", bot_id);

  let bound: PlaceRow | null = null;
  if (input.place_id) {
    const { data, error } = await supabase
      .from(LOCATIONS_TABLES.places)
      .update({
        primary_bot_id: bot_id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.place_id)
      .eq("team_id", team_id)
      .select(PLACE_COLUMNS)
      .single();
    if (error || !data) {
      throw new LocationsStoreError(
        error?.message || "Failed to bind place",
        "PLACE_BIND_FAILED"
      );
    }
    const { error: linkError } = await supabase
      .from(LOCATIONS_TABLES.placeBots)
      .upsert({ place_id: input.place_id, bot_id });
    if (linkError) {
      throw new LocationsStoreError(
        linkError.message,
        "PLACE_BOT_LINK_FAILED"
      );
    }
    bound = data as PlaceRow;
  }

  const places = await listPlacesForTeam({ team_id });
  return { place: bound, places };
}

export async function listPlacesForBot(input: {
  bot_id: string;
  team_id?: string;
}): Promise<PlaceRow[]> {
  const supabase = client();
  const linksQuery = supabase
    .from(LOCATIONS_TABLES.placeBots)
    .select("place_id")
    .eq("bot_id", input.bot_id);
  let primaryQuery = supabase
    .from(LOCATIONS_TABLES.places)
    .select(PLACE_COLUMNS)
    .eq("is_active", true)
    .eq("primary_bot_id", input.bot_id);
  if (input.team_id) primaryQuery = primaryQuery.eq("team_id", input.team_id);

  const [
    { data: links, error: linkError },
    { data: primary, error: primaryError },
  ] = await Promise.all([linksQuery, primaryQuery]);
  if (linkError) {
    throw new LocationsStoreError(linkError.message, "PLACES_LIST_FAILED");
  }
  if (primaryError) {
    throw new LocationsStoreError(primaryError.message, "PLACES_LIST_FAILED");
  }
  const idSet = new Set<string>(
    (links || []).map((r) => r.place_id as string)
  );
  for (const row of primary || []) idSet.add(row.id as string);

  if (idSet.size === 0) return [];

  let byId = supabase
    .from(LOCATIONS_TABLES.places)
    .select(PLACE_COLUMNS)
    .eq("is_active", true)
    .in("id", [...idSet])
    .order("name");
  if (input.team_id) byId = byId.eq("team_id", input.team_id);

  const { data, error } = await byId;
  if (error) {
    throw new LocationsStoreError(error.message, "PLACES_LIST_FAILED");
  }
  const deduped: PlaceRow[] = [];
  const seen = new Set<string>();
  for (const row of (data || []) as PlaceRow[]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    deduped.push(row);
  }
  return deduped;
}

export async function getPlace(place_id: string): Promise<PlaceRow> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select(PLACE_COLUMNS)
    .eq("id", place_id)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_GET_FAILED");
  }
  if (!data) {
    throw new LocationsStoreError("Place not found", "PLACE_NOT_FOUND");
  }
  return data as PlaceRow;
}

export async function getZone(zone_id: string): Promise<ZoneRow | null> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select(
      ZONE_COLUMNS
    )
    .eq("id", zone_id)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "ZONE_GET_FAILED");
  }
  return (data as ZoneRow | null) ?? null;
}

export async function ensureActiveLayout(input: {
  team_id: string;
  place_id: string;
  name?: string;
  notes?: string | null;
}): Promise<{ id: string; place_id: string; status: string; name: string }> {
  const supabase = client();
  const { data: existing, error: findError } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .select("id, place_id, status, name")
    .eq("place_id", input.place_id)
    .eq("status", "active")
    .maybeSingle();

  if (findError) {
    throw new LocationsStoreError(findError.message, "LAYOUT_GET_FAILED");
  }
  if (existing) return existing as { id: string; place_id: string; status: string; name: string };

  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .insert({
      team_id: input.team_id,
      place_id: input.place_id,
      name: input.name?.trim() || "Current layout",
      status: "active",
      notes: input.notes?.trim() || null,
    })
    .select("id, place_id, status, name")
    .single();

  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to create layout",
      "LAYOUT_CREATE_FAILED"
    );
  }
  return data as { id: string; place_id: string; status: string; name: string };
}

export async function createLayout(input: {
  team_id: string;
  place_id: string;
  name?: string;
  notes?: string | null;
  activate?: boolean;
}): Promise<{ id: string; place_id: string; status: string; name: string }> {
  const supabase = client();
  const place = await getPlace(input.place_id);
  if (place.team_id !== input.team_id) {
    throw new LocationsStoreError("Place team mismatch", "FORBIDDEN");
  }

  if (input.activate !== false) {
    await supabase
      .from(LOCATIONS_TABLES.placeLayoutVersions)
      .update({
        status: "archived",
        archived_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("place_id", input.place_id)
      .eq("status", "active");
  }

  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .insert({
      team_id: input.team_id,
      place_id: input.place_id,
      name: input.name?.trim() || "Current layout",
      status: input.activate === false ? "draft" : "active",
      notes: input.notes?.trim() || null,
    })
    .select("id, place_id, status, name")
    .single();

  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to create layout",
      "LAYOUT_CREATE_FAILED"
    );
  }
  return data as { id: string; place_id: string; status: string; name: string };
}

export async function activateLayout(input: {
  layout_version_id: string;
}): Promise<{ id: string; place_id: string; status: string; name: string }> {
  const supabase = client();
  const { data: layout, error } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .select("id, place_id, status, name")
    .eq("id", input.layout_version_id)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "LAYOUT_GET_FAILED");
  }
  if (!layout) {
    throw new LocationsStoreError("Layout not found", "LAYOUT_NOT_FOUND");
  }

  await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .update({
      status: "archived",
      archived_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("place_id", layout.place_id)
    .eq("status", "active")
    .neq("id", layout.id);

  const { data, error: updError } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .update({
      status: "active",
      archived_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", layout.id)
    .select("id, place_id, status, name")
    .single();

  if (updError || !data) {
    throw new LocationsStoreError(
      updError?.message || "Failed to activate layout",
      "LAYOUT_ACTIVATE_FAILED"
    );
  }
  return data as { id: string; place_id: string; status: string; name: string };
}

export async function upsertZone(input: {
  team_id: string;
  layout_version_id: string;
  zone_type: string;
  zone_label: string;
  zone_description?: string | null;
  near_landmark?: string | null;
  placement_note?: string | null;
  category?: string | null;
  linked_place_id?: string | null;
  launch_keyword?: string | null;
  /** Set to write a captured pin. Omit to leave the stored pin unchanged. */
  location?: ZoneLocation | null;
}): Promise<ZoneRow> {
  const supabase = client();
  const { data: layout, error: layoutError } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .select("id, place_id, team_id")
    .eq("id", input.layout_version_id)
    .maybeSingle();
  if (layoutError) {
    throw new LocationsStoreError(layoutError.message, "LAYOUT_GET_FAILED");
  }
  if (!layout) {
    throw new LocationsStoreError("Layout not found", "LAYOUT_NOT_FOUND");
  }
  if (layout.team_id !== input.team_id) {
    throw new LocationsStoreError("Layout team mismatch", "FORBIDDEN");
  }

  const zoneType = input.zone_type.trim();
  const zoneLabel = input.zone_label.trim();
  const launchKeyword =
    input.launch_keyword === undefined
      ? undefined
      : readLaunchKeyword(input.launch_keyword);
  const linkedPlaceId =
    input.linked_place_id === undefined
      ? undefined
      : input.linked_place_id?.trim() || null;
  if (linkedPlaceId) {
    await assertLinkedPlace(
      layout.place_id as string,
      layout.team_id as string,
      linkedPlaceId
    );
  }

  const { data: existing } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select(
      ZONE_COLUMNS
    )
    .eq("layout_version_id", input.layout_version_id)
    .eq("zone_type", zoneType)
    .eq("zone_label", zoneLabel)
    .eq("is_active", true)
    .maybeSingle();

  if (existing) {
    const patch: Record<string, string | number | null> = {
      updated_at: new Date().toISOString(),
    };
    if (input.zone_description !== undefined) {
      patch.zone_description = input.zone_description?.trim() || null;
    }
    if (input.near_landmark !== undefined) {
      patch.near_landmark = input.near_landmark?.trim() || null;
    }
    if (input.placement_note !== undefined) {
      patch.placement_note = input.placement_note?.trim() || null;
    }
    if (input.category !== undefined) {
      patch.category = input.category?.trim() || null;
    }
    if (linkedPlaceId !== undefined) patch.linked_place_id = linkedPlaceId;
    if (launchKeyword !== undefined) patch.launch_keyword = launchKeyword;
    if (input.location !== undefined) {
      patch.latitude = input.location?.latitude ?? null;
      patch.longitude = input.location?.longitude ?? null;
      patch.location_accuracy_m = input.location?.accuracy_m ?? null;
    }
    const { data, error } = await supabase
      .from(LOCATIONS_TABLES.zones)
      .update(patch)
      .eq("id", existing.id)
      .select(
        ZONE_COLUMNS
      )
      .single();
    if (error || !data) {
      throw new LocationsStoreError(
        error?.message || "Failed to update zone",
        "ZONE_UPDATE_FAILED"
      );
    }
    return data as ZoneRow;
  }

  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .insert({
      team_id: input.team_id,
      place_id: layout.place_id,
      layout_version_id: input.layout_version_id,
      zone_type: zoneType,
      zone_label: zoneLabel,
      zone_description: input.zone_description?.trim() || null,
      near_landmark: input.near_landmark?.trim() || null,
      placement_note: input.placement_note?.trim() || null,
      category: input.category?.trim() || null,
      linked_place_id: linkedPlaceId ?? null,
      launch_keyword: launchKeyword ?? null,
      latitude: input.location?.latitude ?? null,
      longitude: input.location?.longitude ?? null,
      location_accuracy_m: input.location?.accuracy_m ?? null,
    })
    .select(
      ZONE_COLUMNS
    )
    .single();

  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to create zone",
      "ZONE_CREATE_FAILED"
    );
  }
  return data as ZoneRow;
}

export async function setZoneLocation(input: {
  team_id: string;
  zone_id: string;
  location: ZoneLocation;
}): Promise<ZoneRow> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .update({
      latitude: input.location.latitude,
      longitude: input.location.longitude,
      location_accuracy_m: input.location.accuracy_m,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.zone_id)
    .eq("team_id", input.team_id)
    .select(ZONE_COLUMNS)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "ZONE_LOCATION_FAILED");
  }
  if (!data) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }
  return data as ZoneRow;
}

/** Rename an existing zone (type + label). Publishes snapshot title updates via republish if needed by caller. */
export async function renameZone(input: {
  team_id: string;
  zone_id: string;
  zone_type: string;
  zone_label: string;
}): Promise<ZoneRow> {
  const supabase = client();
  const zoneType = input.zone_type.trim();
  const zoneLabel = input.zone_label.trim();
  if (!zoneType || !zoneLabel) {
    throw new LocationsStoreError(
      "zone_type and zone_label required",
      "INVALID_REQUEST"
    );
  }

  const { data: existing, error: getError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select(
      ZONE_COLUMNS
    )
    .eq("id", input.zone_id)
    .maybeSingle();
  if (getError) {
    throw new LocationsStoreError(getError.message, "ZONE_GET_FAILED");
  }
  if (!existing || existing.team_id !== input.team_id) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }

  const { data: clash } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select("id")
    .eq("layout_version_id", existing.layout_version_id)
    .eq("zone_type", zoneType)
    .eq("zone_label", zoneLabel)
    .eq("is_active", true)
    .neq("id", input.zone_id)
    .maybeSingle();
  if (clash) {
    throw new LocationsStoreError(
      `Zone already exists: ${zoneType} ${zoneLabel}`,
      "ZONE_EXISTS"
    );
  }

  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .update({
      zone_type: zoneType,
      zone_label: zoneLabel,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.zone_id)
    .select(
      ZONE_COLUMNS
    )
    .single();
  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to rename zone",
      "ZONE_RENAME_FAILED"
    );
  }
  return data as ZoneRow;
}

/** Soft-delete a zone (hidden from lists; items remain for audit). */
export async function deleteZone(input: {
  team_id: string;
  zone_id: string;
}): Promise<{ zone_id: string }> {
  const supabase = client();
  const { data: existing, error: getError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select("id, team_id")
    .eq("id", input.zone_id)
    .maybeSingle();
  if (getError) {
    throw new LocationsStoreError(getError.message, "ZONE_GET_FAILED");
  }
  if (!existing || existing.team_id !== input.team_id) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }

  const { error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .update({
      is_active: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.zone_id);
  if (error) {
    throw new LocationsStoreError(error.message, "ZONE_DELETE_FAILED");
  }
  return { zone_id: input.zone_id };
}

export async function setZoneItems(input: {
  team_id: string;
  zone_id: string;
  items: ZoneItemInput[];
  mode?: "append" | "replace";
}): Promise<{ zone_id: string; item_count: number }> {
  const supabase = client();
  const { data: zone, error: zoneError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select("id, team_id")
    .eq("id", input.zone_id)
    .maybeSingle();
  if (zoneError) {
    throw new LocationsStoreError(zoneError.message, "ZONE_GET_FAILED");
  }
  if (!zone) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }
  if (zone.team_id !== input.team_id) {
    throw new LocationsStoreError("Zone team mismatch", "FORBIDDEN");
  }

  const mode = input.mode === "replace" ? "replace" : "append";
  if (mode === "replace") {
    const { error: delError } = await supabase
      .from(LOCATIONS_TABLES.zoneItems)
      .delete()
      .eq("zone_id", input.zone_id);
    if (delError) {
      throw new LocationsStoreError(delError.message, "ZONE_ITEMS_CLEAR_FAILED");
    }
  }

  const rows = input.items
    .map((item) => {
      const name = asString(item.canonical_name);
      if (!name) return null;
      return {
        team_id: input.team_id,
        zone_id: input.zone_id,
        canonical_name: name,
        raw_label: item.raw_label?.trim() || null,
        brand: item.brand?.trim() || null,
        variant: item.variant?.trim() || null,
        size_text: item.size_text?.trim() || null,
        category_labels: item.category_labels || null,
        shelf_hint: item.shelf_hint?.trim() || null,
      };
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  if (rows.length > 0) {
    const { error } = await supabase.from(LOCATIONS_TABLES.zoneItems).insert(rows);
    if (error) {
      throw new LocationsStoreError(error.message, "ZONE_ITEMS_SET_FAILED");
    }
  }

  const { count, error: countError } = await supabase
    .from(LOCATIONS_TABLES.zoneItems)
    .select("id", { count: "exact", head: true })
    .eq("zone_id", input.zone_id);
  if (countError) {
    throw new LocationsStoreError(countError.message, "ZONE_ITEMS_COUNT_FAILED");
  }

  return { zone_id: input.zone_id, item_count: count || 0 };
}

export async function publishZone(input: {
  team_id: string;
  zone_id: string;
}): Promise<{
  publication_id: string;
  zone_id: string;
  title: string;
  item_count: number;
}> {
  const supabase = client();
  const { data: zone, error: zoneError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select(
ZONE_COLUMNS
    )
    .eq("id", input.zone_id)
    .maybeSingle();
  if (zoneError) {
    throw new LocationsStoreError(zoneError.message, "ZONE_GET_FAILED");
  }
  if (!zone) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }
  if (zone.team_id !== input.team_id) {
    throw new LocationsStoreError("Zone team mismatch", "FORBIDDEN");
  }

  const { data: items, error: itemsError } = await supabase
    .from(LOCATIONS_TABLES.zoneItems)
    .select(
      "canonical_name, raw_label, brand, variant, size_text, category_labels, shelf_hint"
    )
    .eq("zone_id", input.zone_id)
    .order("canonical_name");
  if (itemsError) {
    throw new LocationsStoreError(itemsError.message, "ZONE_ITEMS_GET_FAILED");
  }

  const title = `${zone.zone_type} ${zone.zone_label}`.trim();
  const itemLines = (items || [])
    .map((i) => `- ${i.canonical_name}`)
    .join("\n");
  const content = [
    title,
    zone.zone_description ? `Description: ${zone.zone_description}` : null,
    zone.near_landmark ? `Near: ${zone.near_landmark}` : null,
    zone.latitude != null && zone.longitude != null
      ? `Location: ${Number(zone.latitude).toFixed(5)}, ${Number(zone.longitude).toFixed(5)}`
      : null,
    zone.placement_note ? `Note: ${zone.placement_note}` : null,
    items && items.length > 0 ? `Items:\n${itemLines}` : "Items: (none)",
  ]
    .filter(Boolean)
    .join("\n");

  await supabase
    .from(LOCATIONS_TABLES.zonePublications)
    .update({
      is_current: false,
      publication_status: "superseded",
      updated_at: new Date().toISOString(),
    })
    .eq("zone_id", input.zone_id)
    .eq("is_current", true);

  const { data: pub, error: pubError } = await supabase
    .from(LOCATIONS_TABLES.zonePublications)
    .insert({
      team_id: input.team_id,
      place_id: zone.place_id,
      layout_version_id: zone.layout_version_id,
      zone_id: zone.id,
      title,
      content,
      summary: `${(items || []).length} item(s)`,
      items_snapshot: items || [],
      publication_status: "published",
      is_current: true,
      published_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (pubError || !pub) {
    throw new LocationsStoreError(
      pubError?.message || "Failed to publish zone",
      "ZONE_PUBLISH_FAILED"
    );
  }

  return {
    publication_id: pub.id as string,
    zone_id: zone.id as string,
    title,
    item_count: (items || []).length,
  };
}

export type ZoneListRow = ZoneRow & {
  item_count: number;
};

async function listActiveZonesForPlace(place_id: string): Promise<{
  layout_version_id: string | null;
  zones: ZoneRow[];
}> {
  const supabase = client();
  const { data: layout } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .select("id")
    .eq("place_id", place_id)
    .eq("status", "active")
    .maybeSingle();
  if (!layout?.id) {
    return { layout_version_id: null, zones: [] };
  }

  const { data: zones, error } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select(ZONE_COLUMNS)
    .eq("layout_version_id", layout.id)
    .eq("is_active", true);
  if (error) {
    throw new LocationsStoreError(error.message, "ZONES_LIST_FAILED");
  }
  return {
    layout_version_id: layout.id as string,
    zones: (zones || []) as ZoneRow[],
  };
}

export async function listZonesForPlace(place_id: string): Promise<{
  layout_version_id: string | null;
  zones: ZoneListRow[];
}> {
  const { layout_version_id, zones } = await listActiveZonesForPlace(place_id);
  if (!layout_version_id) {
    return { layout_version_id: null, zones: [] };
  }
  const supabase = client();
  const rows: ZoneListRow[] = [];
  for (const z of zones) {
    const { count } = await supabase
      .from(LOCATIONS_TABLES.zoneItems)
      .select("id", { count: "exact", head: true })
      .eq("zone_id", z.id);
    rows.push({ ...z, item_count: count || 0 });
  }
  rows.sort(compareZones);
  return { layout_version_id, zones: rows };
}

/** Published zones, grouped when any zone has a category. */
export async function getPlaceDirectory(place_id: string): Promise<{
  directory: string;
  visits: Array<{ name: string; keyword: string }>;
}> {
  const supabase = client();
  const [{ zones }, { data: pubs, error }] = await Promise.all([
    listActiveZonesForPlace(place_id),
    supabase
      .from(LOCATIONS_TABLES.zonePublications)
      .select("zone_id")
      .eq("place_id", place_id)
      .eq("is_current", true)
      .eq("publication_status", "published"),
  ]);
  if (error) {
    throw new LocationsStoreError(error.message, "DIRECTORY_FAILED");
  }
  const published = new Set((pubs || []).map((row) => row.zone_id as string));
  const rows = zones.filter((zone) => published.has(zone.id));
  return {
    directory:
      formatPlaceDirectory(rows) || "Nothing is published here yet.",
    visits: listVisitablePlaces(rows),
  };
}

function readLaunchKeyword(value: string | null): string | null {
  if (!value?.trim()) return null;
  const keyword = normalizeLaunchKeyword(value);
  if (!keyword) {
    throw new LocationsStoreError(
      value.trim().toLowerCase().replace(/^(?:demo|visit|shop):/, "") === "exit"
        ? "exit is reserved. Choose another launch keyword."
        : "Use letters, numbers, or hyphens for the launch keyword.",
      "INVALID_REQUEST"
    );
  }
  return keyword;
}

async function assertLinkedPlace(
  placeId: string,
  teamId: string,
  linkedPlaceId: string
): Promise<void> {
  if (linkedPlaceId === placeId) {
    throw new LocationsStoreError(
      "A zone cannot open the place it is already in.",
      "INVALID_REQUEST"
    );
  }
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select("id, team_id")
    .eq("id", linkedPlaceId)
    .maybeSingle();
  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_GET_FAILED");
  }
  if (!data || data.team_id !== teamId) {
    throw new LocationsStoreError("Linked place not found", "PLACE_NOT_FOUND");
  }
}

export type ZoneItemRow = ZoneItemInput & { id: string };

export async function listZoneItems(zone_id: string): Promise<ZoneItemRow[]> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zoneItems)
    .select(
      "id, canonical_name, raw_label, brand, variant, size_text, category_labels, shelf_hint"
    )
    .eq("zone_id", zone_id)
    .order("canonical_name");
  if (error) {
    throw new LocationsStoreError(error.message, "ZONE_ITEMS_GET_FAILED");
  }
  return (data || []) as ZoneItemRow[];
}

export async function removeZoneItem(input: {
  team_id: string;
  zone_id: string;
  item_id: string;
}): Promise<{ zone_id: string; item_count: number }> {
  const supabase = client();
  const { data: zone, error: zoneError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select("id, team_id")
    .eq("id", input.zone_id)
    .maybeSingle();
  if (zoneError) {
    throw new LocationsStoreError(zoneError.message, "ZONE_GET_FAILED");
  }
  if (!zone) {
    throw new LocationsStoreError("Zone not found", "ZONE_NOT_FOUND");
  }
  if (zone.team_id !== input.team_id) {
    throw new LocationsStoreError("Zone team mismatch", "FORBIDDEN");
  }

  const { error } = await supabase
    .from(LOCATIONS_TABLES.zoneItems)
    .delete()
    .eq("id", input.item_id)
    .eq("zone_id", input.zone_id);
  if (error) {
    throw new LocationsStoreError(error.message, "ZONE_ITEM_DELETE_FAILED");
  }

  const { count, error: countError } = await supabase
    .from(LOCATIONS_TABLES.zoneItems)
    .select("id", { count: "exact", head: true })
    .eq("zone_id", input.zone_id);
  if (countError) {
    throw new LocationsStoreError(countError.message, "ZONE_ITEMS_COUNT_FAILED");
  }
  return { zone_id: input.zone_id, item_count: count || 0 };
}

/** Clear all draft items for a zone (does not publish by itself). */
export async function clearZoneItems(input: {
  team_id: string;
  zone_id: string;
}): Promise<{ zone_id: string; item_count: number }> {
  return setZoneItems({
    team_id: input.team_id,
    zone_id: input.zone_id,
    items: [],
    mode: "replace",
  });
}

export async function getPlaceContext(place_id: string): Promise<{
  place: PlaceRow;
  layout_version_id: string | null;
  zone_count: number;
  published_zone_count: number;
}> {
  const place = await getPlace(place_id);
  const supabase = client();
  const { data: layout } = await supabase
    .from(LOCATIONS_TABLES.placeLayoutVersions)
    .select("id")
    .eq("place_id", place_id)
    .eq("status", "active")
    .maybeSingle();

  let zone_count = 0;
  if (layout?.id) {
    const { count } = await supabase
      .from(LOCATIONS_TABLES.zones)
      .select("id", { count: "exact", head: true })
      .eq("layout_version_id", layout.id)
      .eq("is_active", true);
    zone_count = count || 0;
  }

  const { count: published_zone_count } = await supabase
    .from(LOCATIONS_TABLES.zonePublications)
    .select("id", { count: "exact", head: true })
    .eq("place_id", place_id)
    .eq("is_current", true)
    .eq("publication_status", "published");

  return {
    place,
    layout_version_id: (layout?.id as string) || null,
    zone_count,
    published_zone_count: published_zone_count || 0,
  };
}

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function queryTokens(query: string): string[] {
  return normalizeSearchText(query)
    .split(" ")
    .filter((t) => t.length >= 3);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) dp[i][0] = i;
  for (let j = 0; j < cols; j++) dp[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

/** Last-token fallback ignores these — "paper products" must not hit "tomato products". */
const GENERIC_QUERY_TOKENS = new Set([
  "products",
  "product",
  "items",
  "item",
  "goods",
  "stuff",
  "things",
  "section",
  "aisle",
  "shelf",
  "brand",
  "brands",
]);

/**
 * Ambiguous head nouns: "peanut butter" must not match butter cookies.
 * Require every distinctive token instead of primary-alone fallback.
 */
const AMBIGUOUS_PRIMARY_TOKENS = new Set([
  "butter",
  "oil",
  "sauce",
  "milk",
  "cream",
  "juice",
  "cheese",
  "sugar",
  "salt",
  "rice",
  "flour",
  "water",
  "soup",
  "tea",
  "coffee",
  "cookies",
  "cookie",
  "biscuits",
  "biscuit",
  "chips",
  "bars",
  "bar",
  "mix",
  "powder",
  "paste",
  "spread",
]);

/**
 * Category fillers between brand and ambiguous noun.
 * "ruffles potato chips" must match "Ruffles Original" on brand alone —
 * requiring "potato" would miss every branded chip SKU that omits "potato".
 */
const CATEGORY_FILLER_TOKENS = new Set([
  "potato",
  "tortilla",
  "corn",
  "pita",
  "veggie",
  "vegetable",
  "rice",
  "wheat",
  "oat",
  "oats",
  "multi",
  "grain",
]);

function hasWholeToken(hay: string, token: string): boolean {
  const re = new RegExp(`(?:^|\\s)${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`);
  return re.test(hay);
}

/** "crackers" also matches a product named "cracker". */
function wordForms(token: string): string[] {
  const forms = [token];
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) {
    forms.push(token.slice(0, -1));
  }
  return forms;
}

function hayHasToken(hay: string, token: string): boolean {
  if (wordForms(token).some((form) => hasWholeToken(hay, form))) return true;
  return hay.includes(token);
}

function textMatchesQuery(haystack: string, query: string): boolean {
  const hay = normalizeSearchText(haystack);
  const q = normalizeSearchText(query);
  if (!hay || !q) return false;
  // Query contains full item name ("scott toilet tissue" ⊇ "scott")
  if (q.includes(hay) && hay.length >= 3) return true;
  // Multi-word phrase substring, or single-token whole word (scott ≠ scottish)
  if (q.includes(" ")) {
    if (hay.includes(q)) return true;
  } else if (hasWholeToken(hay, q)) {
    return true;
  }
  const tokens = queryTokens(q);
  if (tokens.length === 0) return false;
  // Single token: whole word only, so "scott" does not match "scottish".
  // A plural still matches the singular product ("crackers" → "cracker").
  if (tokens.length === 1) {
    return wordForms(tokens[0]).some((form) => hasWholeToken(hay, form));
  }
  // All tokens, or last token as primary noun when distinctive (≥6): "breakfast cereal"
  if (tokens.every((t) => hay.includes(t))) return true;
  const primary = tokens[tokens.length - 1];
  // "paper products" / "peanut butter" / "ruffles potato chips":
  // drop generics + category fillers; keep brand/specific tokens.
  // Fall back to all non-generic when nothing distinctive remains ("potato chips").
  if (
    GENERIC_QUERY_TOKENS.has(primary) ||
    AMBIGUOUS_PRIMARY_TOKENS.has(primary)
  ) {
    const withoutGeneric = tokens.filter((t) => !GENERIC_QUERY_TOKENS.has(t));
    const distinctive = withoutGeneric.filter(
      (t) =>
        !AMBIGUOUS_PRIMARY_TOKENS.has(t) && !CATEGORY_FILLER_TOKENS.has(t)
    );
    const required =
      distinctive.length > 0 ? distinctive : withoutGeneric;
    return (
      required.length > 0 &&
      required.every((t) => hayHasToken(hay, t))
    );
  }
  return primary.length >= 6 && hayHasToken(hay, primary);
}

/** Softer match for zone labels (e.g. "deli meat" → Delicatessen, "friut" → Fruit). */
function zoneLabelMatchesQuery(zoneHay: string, query: string): boolean {
  if (textMatchesQuery(zoneHay, query)) return true;
  const hay = normalizeSearchText(zoneHay);
  const tokens = queryTokens(query);
  const primary = tokens[tokens.length - 1];
  // "peanut butter" must not soft-hit the Cheese and Butter section on "butter" alone
  if (
    tokens.length >= 2 &&
    primary &&
    AMBIGUOUS_PRIMARY_TOKENS.has(primary)
  ) {
    return false;
  }
  // "deli" in Delicatessen; require token ≥4
  if (tokens.some((t) => t.length >= 4 && hay.includes(t))) return true;

  // Typo tolerance vs zone label tokens only (friut → fruit).
  // Equal-length + dist≤2 catches transpositions; avoid cereal≈cream (diff len).
  const labelTokens = hay.split(" ").filter((t) => t.length >= 4);
  const fuzzySources =
    tokens.length <= 1 ? tokens : [tokens[tokens.length - 1]];
  for (const part of fuzzySources) {
    if (part.length < 4) continue;
    for (const label of labelTokens) {
      if (part[0] !== label[0]) continue;
      const dist = editDistance(part, label);
      if (part.length === label.length && dist <= 2) return true;
      if (Math.abs(part.length - label.length) === 1 && dist <= 1) return true;
    }
  }
  return false;
}

export type PromotionRow = {
  id: string;
  team_id: string;
  place_id: string;
  keywords: string;
  body: string | null;
  image_path: string | null;
  image_url: string | null;
  image_prompt: string | null;
  starts_at: string;
  ends_at: string;
  /** Off: once per conversation. On: every keyword match sends the offer again. */
  send_every_match: boolean;
};

const PROMOTION_COLUMNS =
  "id, team_id, place_id, keywords, body, image_path, image_url, image_prompt, starts_at, ends_at, send_every_match";

function asPromotion(row: Record<string, unknown>): PromotionRow {
  return {
    id: String(row.id),
    team_id: String(row.team_id),
    place_id: String(row.place_id),
    keywords: typeof row.keywords === "string" ? row.keywords : "",
    body: typeof row.body === "string" ? row.body : null,
    image_path: typeof row.image_path === "string" ? row.image_path : null,
    image_url: typeof row.image_url === "string" ? row.image_url : null,
    image_prompt: typeof row.image_prompt === "string" ? row.image_prompt : null,
    starts_at: String(row.starts_at),
    ends_at: String(row.ends_at),
    send_every_match: row.send_every_match === true,
  };
}

export function splitPromotionKeywords(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Every word of the phrase must appear in the shopper's search. */
function keywordPhraseMatchesQuery(phrase: string, query: string): boolean {
  const phraseTokens = queryTokens(phrase);
  const queryForms = new Set(
    queryTokens(query).flatMap((token) => wordForms(token))
  );
  if (phraseTokens.length === 0 || queryForms.size === 0) return false;
  return phraseTokens.every((token) =>
    wordForms(token).some((form) => queryForms.has(form))
  );
}

export async function listPromotionsForPlace(
  place_id: string
): Promise<PromotionRow[]> {
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.promotions)
    .select(PROMOTION_COLUMNS)
    .eq("place_id", place_id)
    .order("starts_at", { ascending: false });
  if (error) {
    throw new LocationsStoreError(error.message, "PROMOTIONS_LIST_FAILED");
  }
  return (data || []).map((row) => asPromotion(row as Record<string, unknown>));
}

export async function savePromotion(input: {
  place_id: string;
  team_id: string;
  id?: string | null;
  keywords: string;
  body?: string | null;
  image_path?: string | null;
  image_url?: string | null;
  image_prompt?: string | null;
  starts_at: string;
  ends_at: string;
  send_every_match?: boolean;
}): Promise<PromotionRow> {
  const keywords = input.keywords.trim();
  if (!keywords) {
    throw new LocationsStoreError("Enter match words", "INVALID_REQUEST");
  }
  const body = input.body?.trim() || null;
  const imageUrl = input.image_url?.trim() || null;
  if (!body && !imageUrl) {
    throw new LocationsStoreError(
      "Add offer text or a picture",
      "INVALID_REQUEST"
    );
  }
  const starts = new Date(input.starts_at);
  const ends = new Date(input.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) {
    throw new LocationsStoreError("Enter a start and an end", "INVALID_REQUEST");
  }
  if (ends.getTime() <= starts.getTime()) {
    throw new LocationsStoreError(
      "The promotion must end after it starts",
      "INVALID_REQUEST"
    );
  }

  const supabase = client();
  const row = {
    team_id: input.team_id,
    place_id: input.place_id,
    keywords,
    body,
    image_path: input.image_path?.trim() || null,
    image_url: imageUrl,
    image_prompt: input.image_prompt?.trim() || null,
    starts_at: starts.toISOString(),
    ends_at: ends.toISOString(),
    send_every_match: input.send_every_match === true,
    updated_at: new Date().toISOString(),
  };
  const id = input.id?.trim() || null;
  const query = id
    ? supabase
        .from(LOCATIONS_TABLES.promotions)
        .update(row)
        .eq("id", id)
        .eq("place_id", input.place_id)
    : supabase.from(LOCATIONS_TABLES.promotions).insert(row);
  const { data, error } = await query.select(PROMOTION_COLUMNS).single();
  if (error || !data) {
    throw new LocationsStoreError(
      error?.message || "Failed to save promotion",
      "PROMOTION_SAVE_FAILED"
    );
  }
  return asPromotion(data as Record<string, unknown>);
}

export async function deletePromotion(input: {
  place_id: string;
  id: string;
}): Promise<void> {
  const supabase = client();
  const { data: existing } = await supabase
    .from(LOCATIONS_TABLES.promotions)
    .select("image_path")
    .eq("id", input.id)
    .eq("place_id", input.place_id)
    .maybeSingle();
  const { error } = await supabase
    .from(LOCATIONS_TABLES.promotions)
    .delete()
    .eq("id", input.id)
    .eq("place_id", input.place_id);
  if (error) {
    throw new LocationsStoreError(error.message, "PROMOTION_DELETE_FAILED");
  }
  const path =
    existing && typeof existing.image_path === "string"
      ? existing.image_path
      : null;
  if (path) {
    await supabase.storage.from(LOCATIONS_PROMOTIONS_BUCKET).remove([path]);
  }
}

export async function matchPromotions(input: {
  place_id: string;
  item_query: string;
}): Promise<
  Array<{
    id: string;
    body: string | null;
    image_url: string | null;
    send_every_match: boolean;
  }>
> {
  const query = input.item_query.trim();
  if (!query) return [];
  const supabase = client();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.promotions)
    .select("id, keywords, body, image_url, send_every_match")
    .eq("place_id", input.place_id)
    .lte("starts_at", now)
    .gt("ends_at", now);
  if (error) {
    throw new LocationsStoreError(error.message, "PROMOTIONS_MATCH_FAILED");
  }
  const matches: Array<{
    id: string;
    body: string | null;
    image_url: string | null;
    send_every_match: boolean;
  }> = [];
  for (const row of data || []) {
    const keywords = typeof row.keywords === "string" ? row.keywords : "";
    const hit = splitPromotionKeywords(keywords).some((phrase) =>
      keywordPhraseMatchesQuery(phrase, query)
    );
    if (!hit) continue;
    const body = typeof row.body === "string" && row.body.trim() ? row.body.trim() : null;
    const imageUrl =
      typeof row.image_url === "string" && row.image_url.trim()
        ? row.image_url.trim()
        : null;
    if (!body && !imageUrl) continue;
    matches.push({
      id: String(row.id),
      body,
      image_url: imageUrl,
      send_every_match: row.send_every_match === true,
    });
  }
  return matches;
}

export async function resolveItem(input: {
  place_id: string;
  item_query: string;
}): Promise<{
  matches: Array<{
    zone_id: string;
    zone_type: string;
    zone_label: string;
    publication_id: string;
    matched_name: string;
    near_landmark: string | null;
    /** Short inventory line for the area, e.g. "beer, craft beer". */
    zone_description: string | null;
    /** Product names when the question named this aisle or section. */
    items?: string[];
  }>;
  /** True only when a search hit the safety ceiling and some matches were left out. */
  truncated: boolean;
  /**
   * Every published aisle that has a What's here list.
   * The shopper model infers from these categories when no product row matches.
   */
  aisle_categories: Array<{ where: string; categories: string }>;
  /** True when the category list was cut for size. */
  aisle_categories_truncated?: boolean;
  promotions: Array<{
    id: string;
    body: string | null;
    image_url: string | null;
    send_every_match: boolean;
  }>;
}> {
  const query = input.item_query.trim();
  if (!query) {
    return { matches: [], truncated: false, aisle_categories: [], promotions: [] };
  }

  const supabase = client();
  const { data: pubs, error } = await supabase
    .from(LOCATIONS_TABLES.zonePublications)
    .select("id, zone_id, items_snapshot, title")
    .eq("place_id", input.place_id)
    .eq("is_current", true)
    .eq("publication_status", "published");

  if (error) {
    throw new LocationsStoreError(error.message, "RESOLVE_FAILED");
  }

  const zoneIds = [...new Set((pubs || []).map((p) => p.zone_id as string))];
  const zoneById = new Map<
    string,
    {
      zone_type: string;
      zone_label: string;
      near_landmark: string | null;
      zone_description: string | null;
    }
  >();
  if (zoneIds.length > 0) {
    const { data: zones } = await supabase
      .from(LOCATIONS_TABLES.zones)
      .select("id, zone_type, zone_label, near_landmark, zone_description")
      .in("id", zoneIds);
    for (const z of zones || []) {
      zoneById.set(z.id as string, {
        zone_type: (z.zone_type as string) || "zone",
        zone_label: (z.zone_label as string) || "",
        near_landmark: (z.near_landmark as string) || null,
        zone_description: (z.zone_description as string) || null,
      });
    }
  }

  type Match = {
    zone_id: string;
    zone_type: string;
    zone_label: string;
    /** Shopper-facing location, e.g. "Aisle 6" or "Household section". */
    where: string;
    publication_id: string;
    matched_name: string;
    near_landmark: string | null;
    zone_description: string | null;
    items?: string[];
  };

  function formatWhere(zoneType: string, zoneLabel: string): string {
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

  function matchRank(zoneType: string): number {
    const t = zoneType.trim().toLowerCase();
    if (t === "aisle") return 0;
    if (t === "section") return 1;
    if (t === "shelf") return 2;
    return 3;
  }
  // Every matching product is returned. The ceiling only stops a runaway query.
  const MAX_ITEM_MATCHES = 200;
  let truncated = false;
  const zoneMatches: Match[] = [];
  const itemMatches: Match[] = [];
  const matchedZones = new Set<string>();
  const numericZone = parseZoneNumberQuery(query);

  function snapshotItemNames(snapshot: unknown): string[] {
    if (!Array.isArray(snapshot)) return [];
    const names: string[] = [];
    for (const item of snapshot) {
      if (!item || typeof item !== "object") continue;
      const row = item as { canonical_name?: unknown; raw_label?: unknown; brand?: unknown };
      const name =
        typeof row.canonical_name === "string"
          ? row.canonical_name
          : typeof row.raw_label === "string"
            ? row.raw_label
            : "";
      if (!name.trim()) continue;
      const brand = typeof row.brand === "string" ? row.brand.trim() : "";
      const shown =
        brand && !normalizeSearchText(name).includes(normalizeSearchText(brand))
          ? `${brand} ${name}`
          : name;
      names.push(shown.trim());
      if (names.length >= 40) break;
    }
    return names;
  }

  // Pass 1: zone labels (prefer "Fruit" section over items named "fruit pastilles")
  for (const pub of pubs || []) {
    const zoneId = pub.zone_id as string;
    const zone = zoneById.get(zoneId);
    const zoneType = zone?.zone_type || "zone";
    const zoneLabel = zone?.zone_label || "";
    const near = zone?.near_landmark || null;
    const summary = zone?.zone_description?.trim() || null;
    const zoneHay = `${zoneType} ${zoneLabel}`;
    const numberHit =
      numericZone != null &&
      zoneLabelNumber(zoneLabel) === numericZone.number &&
      (!numericZone.type || zoneType.trim().toLowerCase() === numericZone.type);
    if (numberHit || (!numericZone && zoneLabelMatchesQuery(zoneHay, query))) {
      const items = snapshotItemNames(pub.items_snapshot);
      zoneMatches.push({
        zone_id: zoneId,
        zone_type: zoneType,
        zone_label: zoneLabel,
        where: formatWhere(zoneType, zoneLabel),
        publication_id: pub.id as string,
        matched_name: formatWhere(zoneType, zoneLabel),
        near_landmark: near,
        zone_description: summary,
        ...(items.length > 0 ? { items } : {}),
      });
      matchedZones.add(zoneId);
    } else if (!numericZone && summary && textMatchesQuery(summary, query)) {
      zoneMatches.push({
        zone_id: zoneId,
        zone_type: zoneType,
        zone_label: zoneLabel,
        where: formatWhere(zoneType, zoneLabel),
        publication_id: pub.id as string,
        matched_name: summary,
        near_landmark: near,
        zone_description: summary,
      });
    }
  }

  // Pass 2: item names for zones not already claimed by label.
  // "aisle 5" is the aisle itself, not a product search, and must not hit aisle 15.
  if (!numericZone) for (const pub of pubs || []) {
    const zoneId = pub.zone_id as string;
    if (matchedZones.has(zoneId)) continue;
    const zone = zoneById.get(zoneId);
    const zoneType = zone?.zone_type || "zone";
    const zoneLabel = zone?.zone_label || "";
    const near = zone?.near_landmark || null;
    const summary = zone?.zone_description?.trim() || null;
    const snapshot = Array.isArray(pub.items_snapshot)
      ? pub.items_snapshot
      : [];
    for (const item of snapshot) {
      if (itemMatches.length >= MAX_ITEM_MATCHES) {
        truncated = true;
        break;
      }
      const name =
        typeof item?.canonical_name === "string"
          ? item.canonical_name
          : typeof item?.raw_label === "string"
            ? item.raw_label
            : "";
      if (!name) continue;
      const brand = typeof item?.brand === "string" ? item.brand : "";
      if (textMatchesQuery(`${name} ${brand}`, query)) {
        const brandText = brand.trim();
        const shown =
          brandText &&
          !normalizeSearchText(name).includes(normalizeSearchText(brandText))
            ? `${brandText} ${name}`
            : name;
        itemMatches.push({
          zone_id: zoneId,
          zone_type: zoneType,
          zone_label: zoneLabel,
          where: formatWhere(zoneType, zoneLabel),
          publication_id: pub.id as string,
          matched_name: shown,
          near_landmark: near,
          zone_description: summary,
        });
      }
    }
    if (truncated) break;
  }

  let matches = [...zoneMatches, ...itemMatches];

  // Prefer multi-token hits: "Scott toilet" keeps Scott TP, drops "Duck toilet cleaner".
  // Ignore ambiguous nouns + category fillers so "ruffles potato chips" keeps Ruffles
  // instead of only generic "potato chips" rows.
  const distinctive = queryTokens(query).filter(
    (t) =>
      !GENERIC_QUERY_TOKENS.has(t) &&
      !AMBIGUOUS_PRIMARY_TOKENS.has(t) &&
      !CATEGORY_FILLER_TOKENS.has(t)
  );
  if (distinctive.length >= 2) {
    const score = (name: string) => {
      const hay = normalizeSearchText(name);
      return distinctive.filter((t) => hayHasToken(hay, t)).length;
    };
    const scored = matches.map((m) => ({ m, n: score(m.matched_name) }));
    const best = scored.reduce((max, s) => Math.max(max, s.n), 0);
    if (best >= 2) {
      matches = scored.filter((s) => s.n >= 2).map((s) => s.m);
    }
  } else if (distinctive.length === 1) {
    const brand = distinctive[0];
    const withBrand = matches.filter((m) => {
      const hay = normalizeSearchText(m.matched_name);
      return hayHasToken(hay, brand);
    });
    if (withBrand.length > 0) {
      matches = withBrand;
    }
  }

  matches.sort((a, b) => matchRank(a.zone_type) - matchRank(b.zone_type));
  const promotions = await matchPromotions({
    place_id: input.place_id,
    item_query: query,
  });
  const aisleSheet = buildAisleCategoryLines([...zoneById.values()]);
  return {
    matches,
    truncated,
    aisle_categories: aisleSheet.lines,
    ...(aisleSheet.truncated ? { aisle_categories_truncated: true } : {}),
    promotions,
  };
}

/** Explicit cross-branch lookup. Never used by the local place resolver. */
export async function resolveGroupItem(input: {
  team_id: string;
  bot_id: string;
  place_id: string;
  item_query: string;
}): Promise<{
  group_id: string;
  group_name: string;
  origin_place_id: string;
  matches: Array<{
    place_id: string;
    place_name: string;
    zone_id: string;
    where: string;
    matched_name: string;
  }>;
  truncated: boolean;
  availability: "not_checked";
}> {
  const query = input.item_query.trim();
  if (!query || query.length > 200) {
    throw new LocationsStoreError("Item query must be 1–200 characters", "INVALID_REQUEST");
  }
  const origin = await getPlace(input.place_id);
  const bound = await listPlacesForBot({ bot_id: input.bot_id, team_id: input.team_id });
  if (!canSearchFromPlace(origin, input.team_id, bound.map((place) => place.id))) {
    if (origin.team_id !== input.team_id || !origin.is_active || !bound.some((place) => place.id === origin.id)) {
      throw new LocationsStoreError("Bot is not bound to this active place on this team", "FORBIDDEN");
    }
    throw new LocationsStoreError("This place has no location group", "GROUP_NOT_ASSIGNED");
  }
  const groupId = origin.group_id!;

  const supabase = client();
  const { data: group, error: groupError } = await supabase
    .from(LOCATIONS_TABLES.groups)
    .select("id, name")
    .eq("id", groupId)
    .eq("team_id", input.team_id)
    .single();
  if (groupError || !group) {
    throw new LocationsStoreError("Location group is unavailable", "GROUP_NOT_FOUND");
  }
  const { data: places, error: placesError } = await supabase
    .from(LOCATIONS_TABLES.places)
    .select("id, name, team_id, group_id, is_active")
    .eq("team_id", input.team_id)
    .eq("group_id", groupId)
    .eq("is_active", true);
  if (placesError) throw new LocationsStoreError(placesError.message, "GROUP_SEARCH_FAILED");
  const placeById = new Map(placesInGroup(places || [], input.team_id, groupId)
    .map((place) => [place.id as string, place.name as string]));
  const placeIds = [...placeById.keys()];
  const empty = {
    group_id: groupId,
    group_name: group.name as string,
    origin_place_id: origin.id,
    matches: [] as Array<{
      place_id: string;
      place_name: string;
      zone_id: string;
      where: string;
      matched_name: string;
    }>,
    truncated: false,
    availability: "not_checked" as const,
  };
  if (placeIds.length === 0) return empty;

  type Publication = { place_id: string; zone_id: string; items_snapshot: unknown };
  const publications: Publication[] = [];
  const pageSize = 500;
  const maxPublications = 5000;
  for (let offset = 0; offset < maxPublications; offset += pageSize) {
    const { data, error } = await supabase
      .from(LOCATIONS_TABLES.zonePublications)
      .select("place_id, zone_id, items_snapshot")
      .in("place_id", placeIds)
      .eq("is_current", true)
      .eq("publication_status", "published")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new LocationsStoreError(error.message, "GROUP_SEARCH_FAILED");
    publications.push(...((data || []) as Publication[]));
    if ((data || []).length < pageSize) break;
    if (offset + pageSize >= maxPublications) {
      throw new LocationsStoreError("Location group map is too large to search safely", "GROUP_SEARCH_LIMIT");
    }
  }

  const found: Array<{ place_id: string; zone_id: string; matched_name: string }> = [];
  let truncated = false;
  for (const pub of publications) {
    if (!placeById.has(pub.place_id) || !Array.isArray(pub.items_snapshot)) continue;
    for (const item of pub.items_snapshot) {
      if (!item || typeof item !== "object") continue;
      const row = item as { canonical_name?: unknown; raw_label?: unknown; brand?: unknown };
      const name = asString(row.canonical_name) || asString(row.raw_label);
      if (!name) continue;
      const brand = asString(row.brand) || "";
      if (!textMatchesQuery(`${name} ${brand}`, query)) continue;
      if (found.length >= 100) {
        truncated = true;
        break;
      }
      found.push({
        place_id: pub.place_id,
        zone_id: pub.zone_id,
        matched_name: brand && !normalizeSearchText(name).includes(normalizeSearchText(brand))
          ? `${brand} ${name}`
          : name,
      });
    }
    if (truncated) break;
  }
  if (found.length === 0) return { ...empty, truncated };

  const zoneIds = [...new Set(found.map((row) => row.zone_id))];
  const { data: zones, error: zonesError } = await supabase
    .from(LOCATIONS_TABLES.zones)
    .select("id, place_id, zone_type, zone_label")
    .in("id", zoneIds);
  if (zonesError) throw new LocationsStoreError(zonesError.message, "GROUP_SEARCH_FAILED");
  const zoneById = new Map((zones || []).map((zone) => [zone.id as string, zone]));
  const matches = found.flatMap((row) => {
    const zone = zoneById.get(row.zone_id);
    if (!zone || zone.place_id !== row.place_id) return [];
    const type = String(zone.zone_type || "zone").trim().toLowerCase();
    const label = String(zone.zone_label || "").trim();
    const where = /^aisle\b/i.test(label)
      ? label
      : type === "aisle"
        ? `Aisle ${label}`
        : type === "section"
          ? `${label} section`
          : type === "shelf"
            ? `${label} shelf`
            : label;
    return [{ ...row, place_name: placeById.get(row.place_id)!, where }];
  });
  matches.sort((a, b) => a.place_name.localeCompare(b.place_name));
  return { ...empty, matches, truncated };
}

export async function getPlaceMap(place_id: string): Promise<{
  place_id: string;
  publications: Array<{
    id: string;
    zone_id: string;
    title: string;
    content: string;
    summary: string | null;
    items_snapshot: unknown;
  }>;
}> {
  await getPlace(place_id);
  const supabase = client();
  const { data, error } = await supabase
    .from(LOCATIONS_TABLES.zonePublications)
    .select("id, zone_id, title, content, summary, items_snapshot")
    .eq("place_id", place_id)
    .eq("is_current", true)
    .eq("publication_status", "published")
    .order("title");
  if (error) {
    throw new LocationsStoreError(error.message, "PLACE_MAP_FAILED");
  }
  return {
    place_id,
    publications: (data || []) as Array<{
      id: string;
      zone_id: string;
      title: string;
      content: string;
      summary: string | null;
      items_snapshot: unknown;
    }>,
  };
}

export async function getCoverage(place_id: string): Promise<{
  place_id: string;
  published_zones: number;
  draft_or_unpublished_zones: number;
}> {
  const ctx = await getPlaceContext(place_id);
  return {
    place_id,
    published_zones: ctx.published_zone_count,
    draft_or_unpublished_zones: Math.max(
      0,
      ctx.zone_count - ctx.published_zone_count
    ),
  };
}
