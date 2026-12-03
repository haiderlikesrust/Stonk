import type { Op, Ops, Progress, Reply } from "./protocol";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; onProgress?: (p: Progress) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function start(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "sigil-keys" });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    const waiting = pending.get(reply.id);
    if (!waiting) return;
    if (reply.kind === "progress") return waiting.onProgress?.(reply.progress);
    pending.delete(reply.id);
    if (reply.kind === "result") waiting.resolve(reply.result);
    else waiting.reject(new Error(reply.message));
  };
  created.onerror = () => {
    for (const waiting of pending.values()) waiting.reject(new Error("The key worker stopped unexpectedly. Reload the page."));
    pending.clear();
    worker = null;
  };
  worker = created;
  return created;
}

/** Runs one operation in the key worker. */
export function keyOp<K extends Op>(op: K, args: Ops[K]["args"], onProgress?: (p: Progress) => void): Promise<Ops[K]["result"]> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, onProgress });
    start().postMessage({ id, op, args });
  });
}
