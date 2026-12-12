import { redirect } from "next/navigation";

import { readMapperSession, getMapperSessionSecret } from "@/lib/auth/mapper-session";
import { readableStoreError } from "@/lib/supabase/errors";
import { listPlacesForTeam } from "@/lib/supabase/store";

import { NewStoreForm } from "./new-store-form";
import { OpenStoreForm } from "./open-store-form";

export default async function HomePage() {
  if (!getMapperSessionSecret()) {
    return (
      <main style={{ padding: "2rem", maxWidth: 640 }}>
        <h1 style={{ fontSize: "1.75rem" }}>Place mapper</h1>
        <p style={{ color: "#666", lineHeight: 1.5 }}>
          Sign-in is not configured yet. Set <code>MAPPER_SESSION_SECRET</code>{" "}
          and <code>CHATIQ_BASE_URL</code>, then open this page again.
        </p>
      </main>
    );
  }

  const session = await readMapperSession();
  if (!session) redirect("/login");

  let places: Awaited<ReturnType<typeof listPlacesForTeam>> = [];
  let loadError: string | null = null;
  try {
    places = await listPlacesForTeam({ team_id: session.team_id });
  } catch (e) {
    loadError = readableStoreError(
      e instanceof Error ? e.message : "Could not load places"
    );
  }

  return (
    <main style={{ padding: "1.5rem", maxWidth: 480, margin: "0 auto" }}>
      <p
        style={{
          margin: 0,
          fontSize: 13,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "#888",
        }}
      >
        Place mapper
      </p>
      <h1 style={{ margin: "4px 0 8px", fontSize: "1.75rem" }}>Your places</h1>
      <p style={{ margin: "0 0 16px", color: "#555", lineHeight: 1.45 }}>
        Pick the place you are visiting. This does not change which place a bot
        answers for.
      </p>
      {loadError ? <p style={{ color: "#b71c1c" }}>{loadError}</p> : null}
      {places.length === 0 && !loadError ? (
        <p style={{ color: "#555", marginTop: 0 }}>No places yet for this team.</p>
      ) : null}
      {places.length > 0 ? (
        <OpenStoreForm
          places={places.map((place) => ({ id: place.id, name: place.name }))}
        />
      ) : null}
      <div style={{ marginTop: 28 }}>
        <NewStoreForm />
      </div>
      <p style={{ marginTop: 24 }}>
        <a href="/groups">Manage location groups</a>
      </p>
      <p style={{ marginTop: 24 }}>
        <a href="/api/auth/logout">Sign out</a>
      </p>
    </main>
  );
}
