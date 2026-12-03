const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

export class RpcError extends Error {
  constructor(
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** One JSON-RPC call from the server. */
export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let response: Response;
  try {
    response = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new RpcError("The Solana RPC did not answer.");
  }
  if (response.status === 429) {
    throw new RpcError("The Solana RPC is rate limiting.", Number(response.headers.get("retry-after")) || 5);
  }
  const body = (await response.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
  if (!response.ok || !body || body.error) {
    throw new RpcError(body?.error?.message ?? `The Solana RPC answered ${response.status}.`);
  }
  return body.result as T;
}
