import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import pricingFixture from "./fixtures/pricing-sol.json";
import {
  buildLaunchInstructions,
  buildLaunchTransaction,
  LaunchBuildError,
  type LaunchPair,
  type LaunchPricing,
} from "@/lib/solana/launchlab";
import { COMPUTE_BUDGET_PROGRAM_ID, LAUNCHLAB_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@/lib/solana/constants";

const pricing = pricingFixture as unknown as LaunchPricing;
const pair: LaunchPair = {
  mint: "So11111111111111111111111111111111111111112", symbol: "SOL", tokenProgram: TOKEN_PROGRAM_ID,
  launchable: true, launchLabReady: true, communityMode: false,
};
const creator = Keypair.generate().publicKey.toBase58();
const mint = Keypair.generate().publicKey.toBase58();
const base = { creator, mint, name: "Sealed Coin", symbol: "SEAL", uri: "https://ipfs.io/ipfs/bafyexample" };

describe("LaunchLab create transaction", () => {
  it("builds a standard launch in the published shape", () => {
    const built = buildLaunchInstructions({ ...base, mode: "standard" }, pair, pricing);
    expect(built.instructions.map((ix) => ix.programId.toBase58())).toEqual([COMPUTE_BUDGET_PROGRAM_ID, LAUNCHLAB_PROGRAM_ID]);
    const create = built.instructions[1];
    expect(create.keys[10].pubkey.toBase58()).toBe(TOKEN_2022_PROGRAM_ID);
    expect(create.keys[11].pubkey.toBase58()).toBe(TOKEN_PROGRAM_ID);
    // Allow-config, then the curve rule last, both read-only and unsigned.
    const [allow, rule] = create.keys.slice(-2);
    expect(allow.pubkey.toBase58()).toBe(pricing.allowConfig.standard);
    expect(rule.pubkey.toBase58()).toBe(pricing.curveRule.standard);
    expect([allow.isSigner, allow.isWritable, rule.isSigner, rule.isWritable]).toEqual([false, false, false, false]);
    expect(create.keys.some((meta) => meta.pubkey.toBase58() === pricing.platform.standard)).toBe(true);
    expect(built.taxBps).toBe(0);
  });

  it("is signed by the creator and the new mint only, and the creator pays", () => {
    const built = buildLaunchInstructions({ ...base, mode: "standard", priorityMicroLamports: 1000 }, pair, pricing);
    const tx = buildLaunchTransaction(built, creator, { blockhash: PublicKey.default.toBase58(), lastValidBlockHeight: 1 });
    const message = tx.compileMessage();
    const signers = message.accountKeys.slice(0, message.header.numRequiredSignatures).map((k) => k.toBase58());
    expect(signers).toEqual([creator, mint]);
    expect(built.instructions).toHaveLength(3);
    expect(tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThan(1232);
  });

  it("uses the reward platform and a published tax tier for Holder Rewards", () => {
    const built = buildLaunchInstructions({ ...base, mode: "holder-rewards", taxBps: 300 }, pair, pricing);
    const create = built.instructions[1];
    expect(create.keys.some((meta) => meta.pubkey.toBase58() === pricing.platform.reward)).toBe(true);
    expect(create.keys.at(-1)!.pubkey.toBase58()).toBe(pricing.curveRule.reward);
    expect(built.taxBps).toBe(300);
    // The tax rate is in the instruction data, so a taxed create differs from an untaxed one.
    const plain = buildLaunchInstructions({ ...base, mode: "standard" }, pair, pricing).instructions[1];
    expect(create.data.equals(plain.data)).toBe(false);
  });

  it("refuses what the platform does not publish", () => {
    const refuse = (fn: () => unknown, pattern: RegExp) => {
      expect(fn).toThrow(LaunchBuildError);
      expect(fn).toThrow(pattern);
    };
    refuse(() => buildLaunchInstructions({ ...base, mode: "holder-rewards", taxBps: 250 }, pair, pricing), /holder tax/);
    refuse(() => buildLaunchInstructions({ ...base, mode: "holder-rewards" }, pair, pricing), /holder tax/);
    refuse(() => buildLaunchInstructions({ ...base, mode: "standard", taxBps: 100 }, pair, pricing), /no transfer tax/);
    refuse(() => buildLaunchInstructions({ ...base, mode: "community", taxBps: 100 }, pair, pricing), /Community Mode/);
    refuse(() => buildLaunchInstructions({ ...base, mode: "standard", name: "x".repeat(33) }, pair, pricing), /name/);
    refuse(() => buildLaunchInstructions({ ...base, mode: "standard" }, { ...pair, launchLabReady: false }, pricing), /not launchable/);
  });

  it("stops when the pricing answer and the derived accounts disagree", () => {
    const other = Keypair.generate().publicKey.toBase58();
    const tampered = { ...pricing, curveRule: { ...pricing.curveRule, standard: other } };
    expect(() => buildLaunchInstructions({ ...base, mode: "standard" }, pair, tampered)).toThrow(/differ/);
    const program = { ...pricing, curve: { ...pricing.curve, programId: other } };
    expect(() => buildLaunchInstructions({ ...base, mode: "standard" }, pair, program)).toThrow(/does not recognise/);
  });
});
