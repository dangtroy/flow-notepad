/**
 * Flow keeps the last copy of what you saw (pad, notes, stream, tags) on this
 * device, so opening the app shows it at once and refreshes quietly behind it.
 * The copy lives in this browser's IndexedDB and is wiped on sign-out.
 */
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Query, QueryClient } from "@tanstack/react-query";
import type { PersistQueryClientOptions } from "@tanstack/react-query-persist-client";
import { createStore, del, get, set } from "idb-keyval";

const CACHE_KEY = "flow-query-cache";
/** Bump when a cached shape changes so an old copy is thrown away, not shown. */
const CACHE_VERSION = "1";
const MAX_AGE = 7 * 24 * 3600_000;

/** Things not worth keeping: one-off lookups, settings secrets, edit history. */
const SKIP = new Set(["inbound-status", "message-revisions", "link-preview", "ask"]);

let store: ReturnType<typeof createStore> | null = null;
function idb() {
  store ??= createStore("flow", "cache");
  return store;
}

export function cacheOptions(): Omit<PersistQueryClientOptions, "queryClient"> | null {
  if (typeof window === "undefined" || !("indexedDB" in window)) return null;
  return {
    persister: createAsyncStoragePersister({
      key: CACHE_KEY,
      throttleTime: 1500,
      storage: {
        getItem: (key) => get<string>(key, idb()).then((value) => value ?? null),
        setItem: (key, value: string) => set(key, value, idb()),
        removeItem: (key) => del(key, idb()),
      },
    }),
    maxAge: MAX_AGE,
    buster: CACHE_VERSION,
    dehydrateOptions: {
      shouldDehydrateQuery: (query: Query) =>
        query.state.status === "success" &&
        !SKIP.has(String(query.queryKey[0])) &&
        // A list holding a note that's still saving waits until it's saved.
        !JSON.stringify(query.state.data ?? null).includes('"id":"temp-'),
    },
  };
}

/** Sign-out: forget everything in memory and on this device. */
export async function clearCache(queryClient: QueryClient) {
  queryClient.clear();
  if (typeof window === "undefined") return;
  await del(CACHE_KEY, idb()).catch(() => undefined);
}
