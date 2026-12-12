export type GroupPlace = {
  id: string;
  team_id: string;
  group_id: string | null;
  is_active: boolean;
};

/** The caller's bot must be bound to the active origin place on its own team. */
export function canSearchFromPlace(
  origin: GroupPlace,
  teamId: string,
  boundPlaceIds: readonly string[]
): boolean {
  return origin.team_id === teamId &&
    origin.is_active &&
    Boolean(origin.group_id) &&
    boundPlaceIds.includes(origin.id);
}

/** Defense in depth after the database filters: no other team or group is included. */
export function placesInGroup<T extends GroupPlace>(
  places: readonly T[],
  teamId: string,
  groupId: string
): T[] {
  return places.filter((place) =>
    place.team_id === teamId && place.group_id === groupId && place.is_active
  );
}
