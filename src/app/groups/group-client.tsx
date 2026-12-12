"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { createGroup, setPlaceGroup } from "./actions";

type Group = { id: string; name: string };
type Place = { id: string; name: string; group_id: string | null };

export function GroupClient({ groups, places }: { groups: Group[]; places: Place[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <>
      <form onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        startTransition(async () => {
          const result = await createGroup(name);
          if (!result.ok) return setError(result.error);
          setName("");
          router.refresh();
        });
      }} style={{ display: "flex", gap: 8, margin: "20px 0 28px" }}>
        <input
          aria-label="New location group name"
          placeholder="New group name, e.g. Bookstore"
          maxLength={120}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          style={{ flex: 1, minWidth: 0, padding: 10, fontSize: 16, border: "1px solid #ccc", borderRadius: 8 }}
        />
        <button disabled={pending || !name.trim()} type="submit" style={{ padding: "10px 14px" }}>
          Add group
        </button>
      </form>
      {error ? <p role="alert" style={{ color: "#b71c1c" }}>{error}</p> : null}
      <h2 style={{ fontSize: "1.2rem" }}>Branches</h2>
      {places.length === 0 ? <p>No places yet. Add one from Your places.</p> : null}
      {places.map((place) => (
        <label key={place.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 0", borderBottom: "1px solid #ddd" }}>
          <span>{place.name}</span>
          <select
            key={`${place.id}:${place.group_id || "none"}`}
            aria-label={`Location group for ${place.name}`}
            defaultValue={place.group_id || ""}
            disabled={pending}
            onChange={(event) => {
              setError(null);
              const groupId = event.target.value || null;
              const select = event.currentTarget;
              startTransition(async () => {
                const result = await setPlaceGroup({ placeId: place.id, groupId });
                if (!result.ok) {
                  select.value = place.group_id || "";
                  return setError(result.error);
                }
                router.refresh();
              });
            }}
            style={{ padding: 8, maxWidth: 190 }}
          >
            <option value="">No group</option>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </label>
      ))}
    </>
  );
}
