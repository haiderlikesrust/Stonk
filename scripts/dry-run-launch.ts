/**
 * Dry run of the LaunchLab create transaction against Solana mainnet.
 *
 * Builds the same transaction the site builds, for each mode and for a
 * Token-2022 quote, and asks the RPC to simulate it. Nothing is signed and
 * nothing is sent. The fee payer is a recent StonkFun creator that holds some
 * SOL, used only so the simulation has an account to charge.
 *
 *   npx tsx scripts/dry-run-launch.ts
 */
import { Keypair } from "@solana/web3.js";
import { buildLaunchInstructions, buildLaunchTransaction, type LaunchPair, type LaunchPricing } from "../src/lib/solana/launchlab";
import type { LaunchMode } from "../src/lib/pq/types";

const API = `${process.env.STONKFUN_ORIGIN || "https://www.stonkfun.xyz"}/api/public/v1`;
const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const SOL = "So11111111111111111111111111111111111111112";
const SPYX = "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W"; // a Token-2022 quote

async function get<T>(path: string): Promise<T> {
  return ((await (await fetch(API + path)).json()) as { data: T }).data;
}

type RpcReply<T> = { result?: T; error?: unknown };
async function rpc<T>(method: string, params: unknown[]): Promise<RpcReply<T>> {
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return (await response.json()) as RpcReply<T>;
}

const CASES: { quote: string; mode: LaunchMode; taxBps?: number; thick?: boolean }[] = [
  { quote: SOL, mode: "standard" },
  { quote: SOL, mode: "holder-rewards", taxBps: 100 },
  { quote: SOL, mode: "holder-rewards", taxBps: 300, thick: true },
  { quote: SPYX, mode: "community", taxBps: 100 },
  { quote: SPYX, mode: "standard" },
];

async function main() {
  const { launches } = await get<{ launches: { creator: string }[] }>("/launches?pageSize=20");
  let creator = "";
  for (const launch of launches) {
    const balance = await rpc<{ value: number }>("getBalance", [launch.creator]);
    if ((balance.result?.value ?? 0) > 200_000_000) {
      creator = launch.creator;
      break;
    }
  }
  if (!creator) throw new Error("No recent creator with enough SOL to simulate as.");
  console.log(`Simulating as ${creator}. Nothing is sent.\n`);

  const { pairs } = await get<{ pairs: LaunchPair[] }>("/pairs?launchable=true&launchLabReady=true");
  let failed = 0;
  for (const { quote, mode, taxBps, thick } of CASES) {
    const label = `${mode}${taxBps ? ` ${taxBps / 100}%` : ""}${thick ? " (thick curve)" : ""}`;
    try {
      const pair = pairs.find((candidate) => candidate.mint === quote);
      if (!pair) throw new Error(`${quote} is not launchable right now`);
      const pricing = await get<LaunchPricing>(`/launchlab/${thick ? "thickraise" : "pricing"}?quoteMint=${quote}`);
      const built = buildLaunchInstructions(
        { creator, mint: Keypair.generate().publicKey.toBase58(), name: "Sigil Dry Run", symbol: "SIGIL", uri: "https://ipfs.io/ipfs/bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy", mode, taxBps },
        pair,
        pricing,
      );
      const recent = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
      if (!recent.result) throw new Error("the RPC returned no blockhash");
      const raw = buildLaunchTransaction(built, creator, recent.result.value).serialize({ requireAllSignatures: false, verifySignatures: false });
      const simulated = await rpc<{ value: { err: unknown; logs?: string[]; unitsConsumed?: number } }>("simulateTransaction", [
        raw.toString("base64"),
        { encoding: "base64", sigVerify: false, commitment: "confirmed" },
      ]);
      const outcome = simulated.result?.value;
      const error = outcome ? outcome.err : simulated.error;
      console.log(`${error ? "FAIL" : "ok  "}  ${pair.symbol.padEnd(5)} ${label}: ${raw.length} bytes, ${outcome?.unitsConsumed ?? "?"} compute units`);
      if (error) {
        failed += 1;
        console.log(`      ${JSON.stringify(error)}\n      ${(outcome?.logs ?? []).slice(-8).join("\n      ")}`);
      }
    } catch (problem) {
      failed += 1;
      console.log(`FAIL  ${label}: ${(problem as Error).message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

main();
