import { getLocationsServiceToken } from "@/lib/env";

export type HostVisitRoute = {
  keyword: string;
  targetName: string;
};

export type HostVisitRoutesResult = {
  routes: HostVisitRoute[];
  enabled: boolean;
  error: string | null;
};

function chatiqBaseUrl(): string {
  const raw = process.env.CHATIQ_BASE_URL?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

/** Keywords already saved on the place's bot in ChatIQ. */
export async function loadHostVisitRoutes(input: {
  teamId: string;
  botId: string;
}): Promise<HostVisitRoutesResult> {
  const service = getLocationsServiceToken();
  if (!service) {
    return {
      routes: [],
      enabled: false,
      error: "ChatIQ is not configured for this mapper.",
    };
  }

  let response: Response;
  try {
    response = await fetch(`${chatiqBaseUrl()}/api/locations/visit-routes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${service}`,
      },
      body: JSON.stringify({ team_id: input.teamId, bot_id: input.botId }),
      cache: "no-store",
    });
  } catch {
    return {
      routes: [],
      enabled: false,
      error: "Could not reach ChatIQ for visit routes.",
    };
  }

  const json = (await response.json().catch(() => null)) as {
    ok?: boolean;
    enabled?: boolean;
    routes?: Array<{ keyword?: string; target_name?: string }>;
  } | null;
  if (!response.ok || !json?.ok || !Array.isArray(json.routes)) {
    return {
      routes: [],
      enabled: false,
      error: "Could not load this bot's visit routes.",
    };
  }

  const routes: HostVisitRoute[] = [];
  for (const route of json.routes) {
    const keyword = typeof route.keyword === "string" ? route.keyword.trim() : "";
    const targetName =
      typeof route.target_name === "string" ? route.target_name.trim() : "";
    if (!keyword) continue;
    routes.push({ keyword, targetName: targetName || keyword });
  }
  return { routes, enabled: Boolean(json.enabled), error: null };
}
