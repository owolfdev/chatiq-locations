import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  getSupabaseSecretKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "./env";

let cached: SupabaseClient | null = null;

const STORE_FETCH_TIMEOUT_MS = 12_000;

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), STORE_FETCH_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeout.signal])
    : timeout.signal;
  return fetch(input, { ...init, signal }).finally(() => clearTimeout(timer));
}

/**
 * Secret-key client for service-to-service locations APIs.
 * Bypasses RLS — never expose to the browser.
 */
export function createLocationsAdminClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (cached) return cached;

  const url = getSupabaseUrl();
  const key = getSupabaseSecretKey();
  if (!url || !key) return null;

  cached = createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: fetchWithTimeout,
    },
  });
  return cached;
}
