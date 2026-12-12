import { redirect } from "next/navigation";

import { getMapperSessionSecret, readMapperSession } from "@/lib/auth/mapper-session";
import { listLocationGroups, listPlacesForTeam } from "@/lib/supabase/store";
import { GroupClient } from "./group-client";

export default async function GroupsPage() {
  if (!getMapperSessionSecret()) redirect("/");
  const session = await readMapperSession();
  if (!session) redirect("/login?next=/groups");
  const [groups, places] = await Promise.all([
    listLocationGroups(session.team_id),
    listPlacesForTeam({ team_id: session.team_id }),
  ]);
  return (
    <main style={{ padding: "1.5rem", maxWidth: 560, margin: "0 auto" }}>
      <a href="/">← Your places</a>
      <h1 style={{ fontSize: "1.75rem", marginBottom: 8 }}>Location groups</h1>
      <p style={{ color: "#555", lineHeight: 1.5 }}>
        Group branches that may appear together in a cross-branch search. Each bot still answers for its own bound place by default.
      </p>
      <GroupClient groups={groups} places={places} />
    </main>
  );
}
