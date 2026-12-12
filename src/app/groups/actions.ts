"use server";

import { readMapperSession } from "@/lib/auth/mapper-session";
import { assignPlaceToGroup, createLocationGroup } from "@/lib/supabase/store";

export async function createGroup(name: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await readMapperSession();
  if (!session) return { ok: false, error: "Sign in again." };
  try {
    await createLocationGroup({ team_id: session.team_id, name });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not create group." };
  }
}

export async function setPlaceGroup(input: {
  placeId: string;
  groupId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await readMapperSession();
  if (!session) return { ok: false, error: "Sign in again." };
  try {
    await assignPlaceToGroup({
      team_id: session.team_id,
      place_id: input.placeId,
      group_id: input.groupId,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not assign place." };
  }
}
