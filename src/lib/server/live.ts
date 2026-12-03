import { getDatabase, getLogStore } from "@/lib/log";
import { summarizeEntry, type EntrySummary } from "@/lib/log/view";

type Listener = (entry: EntrySummary) => void;
type Hub = { listeners: Set<Listener>; started?: Promise<void> };
const shared = globalThis as unknown as { __sigilLive?: Hub };
shared.__sigilLive ??= { listeners: new Set() };
const hub = shared.__sigilLive;

/** One LISTEN connection per server process, fanned out to every open stream. */
function start(): Promise<void> {
  hub.started ??= (async () => {
    const db = await getDatabase();
    await db.listen("sigil_log", async (payload) => {
      const seq = Number(payload);
      if (!Number.isInteger(seq) || hub.listeners.size === 0) return;
      try {
        const entry = await (await getLogStore()).entry(seq);
        if (!entry) return;
        const summary = summarizeEntry(entry);
        for (const listener of hub.listeners) listener(summary);
      } catch {
        // A missed live event is not a lost entry: clients re-read the log on reconnect.
      }
    });
  })();
  hub.started.catch(() => {
    hub.started = undefined;
  });
  return hub.started;
}

export async function subscribe(listener: Listener): Promise<() => void> {
  await start();
  hub.listeners.add(listener);
  return () => hub.listeners.delete(listener);
}

export const liveListeners = () => hub.listeners.size;
