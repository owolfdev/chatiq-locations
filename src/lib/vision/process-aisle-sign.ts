import { getPlace } from "@/lib/supabase/store";
import { MAX_PHOTO_BYTES } from "@/lib/vision/constants";
import { fileToDataUrl, readAisleSignImage } from "@/lib/vision/extract-zone-images";

export type AisleSignResult =
  | {
      ok: true;
      aisle_label: string | null;
      entries: string[];
    }
  | { ok: false; error: string };

/**
 * Read one aisle-sign photo into an aisle number and a What's here list.
 * Does not publish. The mapper reviews the result, then Save zone writes it.
 */
export async function readAisleSignCore(formData: FormData): Promise<AisleSignResult> {
  try {
    const place_id = String(formData.get("place_id") || "").trim();
    if (!place_id) return { ok: false, error: "place_id required" };
    await getPlace(place_id);

    const files = formData
      .getAll("photos")
      .filter((value): value is File => value instanceof File && value.size > 0);
    if (files.length === 0) {
      return { ok: false, error: "Add a photo of the aisle sign" };
    }
    const file = files[0];
    if (file.size > MAX_PHOTO_BYTES) {
      return {
        ok: false,
        error: "That sign photo is still too large after compress (max 2.5MB).",
      };
    }
    if (file.type && !file.type.startsWith("image/")) {
      return { ok: false, error: "That file is not an image" };
    }

    const reading = await readAisleSignImage(await fileToDataUrl(file));
    if (!reading.aisle_label && reading.entries.length === 0) {
      return {
        ok: false,
        error: "Could not read an aisle number or a list from that sign.",
      };
    }
    return {
      ok: true,
      aisle_label: reading.aisle_label,
      entries: reading.entries,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Aisle sign read failed",
    };
  }
}
