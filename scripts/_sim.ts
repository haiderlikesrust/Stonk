import { Keypair } from "@solana/web3.js";
import { buildLaunchInstructions, buildLaunchTransaction } from "../src/lib/solana/launchlab";
const API = "https://stonkfun.xyz/api/public/v1";
const RPC = "https://api.mainnet-beta.solana.com";
const get = async (p: string) => (await (await fetch(API + p)).json()).data;
const rpc = async (method: string, params: unknown[]) =>
  (await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json());
(async () => {
  const launches = await get("/launches?pageSize=20");
  let creator = "";
  for (const l of launches.launches) {
    const b = await rpc("getBalance", [l.creator]);
    if (b.result?.value > 200_000_000) { creator = l.creator; console.log("payer", creator, b.result.value / 1e9); break; }
  }
  if (!creator) throw new Error("no funded creator found");
  const { pairs } = await get("/pairs?launchable=true&launchLabReady=true");
  const cases: [string, string, number | undefined, boolean][] = [
    ["So11111111111111111111111111111111111111112", "standard", undefined, false],
    ["So11111111111111111111111111111111111111112", "holder-rewards", 100, false],
    ["So11111111111111111111111111111111111111112", "holder-rewards", 300, true],
    ["XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", "community", 100, false],
    ["XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", "standard", undefined, false],
  ];
  for (const [quote, mode, taxBps, thick] of cases) {
    try {
      const pair = pairs.find((p: any) => p.mint === quote);
      const pricing = await get(`/launchlab/${thick ? "thickraise" : "pricing"}?quoteMint=${quote}`);
      const mint = Keypair.generate().publicKey.toBase58();
      const built = buildLaunchInstructions({ creator, mint, name: "Sigil Dry Run", symbol: "SIGIL", uri: "https://ipfs.io/ipfs/bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy", mode: mode as any, taxBps }, pair, pricing);
      const bh = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
      const tx = buildLaunchTransaction(built, creator, bh.result.value);
      const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const sim = await rpc("simulateTransaction", [raw.toString("base64"), { encoding: "base64", sigVerify: false, commitment: "confirmed" }]);
      console.log(pair.symbol, mode, taxBps, thick ? "thick" : "", "bytes", raw.length, "err", JSON.stringify(sim.result?.value?.err ?? sim.error), "units", sim.result?.value?.unitsConsumed);
      if (sim.result?.value?.err) console.log((sim.result.value.logs ?? []).slice(-8).join("\n"));
    } catch (e: any) { console.log(quote.slice(0, 6), mode, "THROW", e.message); }
  }
})();
