/**
 * The LaunchLab pool account: where Solana itself records which wallet created
 * a coin. Small and dependency-light on purpose, so the server and the Verify
 * page in the browser read it the same way.
 */
import { PublicKey } from "@solana/web3.js";
import { LAUNCHLAB_PROGRAM_ID } from "./constants";

/** Byte offsets in the pool account. A test pins these to the Raydium SDK's layout. */
export const POOL_LAYOUT = { size: 429, platform: 173, mint: 205, creator: 333 } as const;

const SEED = new TextEncoder().encode("pool");

/** The address of the LaunchLab pool for a coin and its quote token. */
export function poolAddress(mint: string, quoteMint: string): string {
  const [address] = PublicKey.findProgramAddressSync(
    [SEED, new PublicKey(mint).toBytes(), new PublicKey(quoteMint).toBytes()],
    new PublicKey(LAUNCHLAB_PROGRAM_ID),
  );
  return address.toBase58();
}

export type PoolFacts = { mint: string; creator: string; platform: string };

/** Reads the coin, its creator and its platform out of a pool account's data. Null when the data is not a pool. */
export function readPool(data: Uint8Array): PoolFacts | null {
  if (data.length < POOL_LAYOUT.size) return null;
  const key = (offset: number) => new PublicKey(data.subarray(offset, offset + 32)).toBase58();
  return { mint: key(POOL_LAYOUT.mint), creator: key(POOL_LAYOUT.creator), platform: key(POOL_LAYOUT.platform) };
}
