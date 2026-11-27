import { NextResponse } from "next/server";

import { readAisleSignCore } from "@/lib/vision/process-aisle-sign";

export const maxDuration = 60;
export const runtime = "nodejs";

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Upload too large or invalid. Use one photo of the aisle sign." },
      { status: 413 }
    );
  }

  const result = await readAisleSignCore(formData);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
