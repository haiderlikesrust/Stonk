import { fail, HttpError, limit } from "@/lib/server/http";
import { liveListeners, subscribe } from "@/lib/server/live";

const MAX_STREAMS = 2_000;

/** Server-sent events: one "entry" event for every new line in the transparency log. */
export async function GET(request: Request) {
  try {
    await limit(request, "stream", 30);
    if (liveListeners() >= MAX_STREAMS) {
      throw new HttpError(503, "service_unavailable", "Too many live connections. Try again shortly.", 30);
    }
    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            cleanup();
          }
        };
        const stop = await subscribe((entry) => send(`event: entry\nid: ${entry.seq}\ndata: ${JSON.stringify(entry)}\n\n`));
        const beat = setInterval(() => send(": keep-alive\n\n"), 25_000);
        cleanup = () => {
          clearInterval(beat);
          stop();
        };
        request.signal.addEventListener("abort", () => {
          cleanup();
          try {
            controller.close();
          } catch {}
        });
        send("retry: 5000\n: connected\n\n");
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (error) {
    return fail(error, { cors: true });
  }
}
