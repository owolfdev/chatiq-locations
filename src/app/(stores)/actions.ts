"use server";

import { readMapperSession } from "@/lib/auth/mapper-session";
import { createPlace } from "@/lib/supabase/store";

export async function createMapperStore(
  name: string
): Promise<{ ok: true; placeId: string } | { ok: false; error: string }> {
  const session = await readMapperSession();
  if (!session) return { ok: false, error: "Sign in again." };

  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Enter a store name." };
  if (trimmed.length > 120) return { ok: false, error: "Keep the name to 120 characters." };

  try {
    const place = await createPlace({
      team_id: session.team_id,
      name: trimmed,
    });
    return { ok: true, placeId: place.id };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Could not create the store.",
    };
  }
}
