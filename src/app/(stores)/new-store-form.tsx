"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { createMapperStore } from "./actions";

export function NewStoreForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || pending) return;
    setError(null);
    setPending(true);
    const res = await createMapperStore(name);
    if (!res.ok) {
      setError(res.error);
      setPending(false);
      return;
    }
    router.push(`/store?place_id=${encodeURIComponent(res.placeId)}`);
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <label style={label}>
        New place
        <input
          name="name"
          value={name}
          required
          maxLength={120}
          placeholder="Place name"
          aria-label="New place name"
          onChange={(e) => setName(e.target.value)}
          style={input}
        />
      </label>
      <button type="submit" disabled={pending || !name.trim()} style={button}>
        {pending ? "Creating…" : "New place"}
      </button>
      <p style={hint}>
        This adds a place for your team. A bot stays on its current place until you bind it in ChatIQ.
      </p>
      {error ? <p style={{ color: "#b71c1c", margin: 0 }}>{error}</p> : null}
    </form>
  );
}

const label: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  fontSize: 14,
};

const input: CSSProperties = {
  font: "inherit",
  fontSize: 16,
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid #ccc",
  background: "#fff",
};

const button: CSSProperties = {
  font: "inherit",
  fontSize: 16,
  padding: "12px 14px",
  borderRadius: 8,
  border: "1px solid #111",
  background: "#fff",
  color: "#111",
};

const hint: CSSProperties = {
  margin: 0,
  color: "#555",
  fontSize: 14,
  lineHeight: 1.45,
};
