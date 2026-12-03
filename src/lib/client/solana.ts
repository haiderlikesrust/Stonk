import { Buffer } from "buffer";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import { toB58 } from "@/lib/pq/bytes";
import { COMPUTE_BUDGET_PROGRAM_ID, LAUNCHLAB_PROGRAM_ID } from "@/lib/solana/constants";

type RpcReply<T> = { result?: T; error?: { message?: string; data?: { logs?: string[] } } };

/** A JSON-RPC call through Sigil's allowlisted RPC proxy. */
export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  } catch {
    throw new Error("Could not reach the Solana network. Check your connection.");
  }
  const body = (await response.json().catch(() => null)) as (RpcReply<T> & { error?: { message?: string } }) | null;
  if (response.status === 429) throw new Error("The Solana RPC is busy. Wait a few seconds and try again.");
  if (!body || body.error) throw new Error(body?.error?.message ?? `The Solana RPC answered ${response.status}.`);
  return body.result as T;
}

/**
 * A new mint address for the coin, made in this tab. Its secret half signs the
 * create transaction once and is then thrown away: it is never stored or sent.
 */
export const newMintKeypair = (): Keypair => Keypair.generate();

/**
 * The server built the launch transaction; before anyone signs it, check that
 * it is what was asked for: the creator pays, only the creator and the new
 * mint sign, and it calls nothing but the compute budget and LaunchLab.
 */
export function inspectLaunchTransaction(encoded: string, expected: { creator: string; mint: string }): Transaction {
  const transaction = Transaction.from(Buffer.from(encoded, "base64"));
  const message = transaction.compileMessage();
  const signers = message.accountKeys.slice(0, message.header.numRequiredSignatures).map((key) => key.toBase58());
  if (transaction.feePayer?.toBase58() !== expected.creator) throw new Error("The launch transaction names a different fee payer. Not signing.");
  if (signers.length !== 2 || !signers.includes(expected.creator) || !signers.includes(expected.mint)) {
    throw new Error("The launch transaction asks for unexpected signatures. Not signing.");
  }
  const programs = transaction.instructions.map((instruction) => instruction.programId.toBase58());
  const creates = programs.filter((program) => program === LAUNCHLAB_PROGRAM_ID).length;
  if (creates !== 1 || programs.some((program) => program !== LAUNCHLAB_PROGRAM_ID && program !== COMPUTE_BUDGET_PROGRAM_ID)) {
    throw new Error("The launch transaction calls an unexpected program. Not signing.");
  }
  return transaction;
}

export type AnyTransaction = Transaction | VersionedTransaction;

/** Decodes a transaction StonkFun prepared (fee claims, legacy launch payment). */
export function decodeTransaction(encoded: string): AnyTransaction {
  const bytes = Buffer.from(encoded, "base64");
  try {
    return Transaction.from(bytes);
  } catch {
    return VersionedTransaction.deserialize(bytes);
  }
}

export function requiredSigners(transaction: AnyTransaction): string[] {
  if (transaction instanceof Transaction) {
    const message = transaction.compileMessage();
    return message.accountKeys.slice(0, message.header.numRequiredSignatures).map((key) => key.toBase58());
  }
  const { message } = transaction;
  return message.staticAccountKeys.slice(0, message.header.numRequiredSignatures).map((key) => key.toBase58());
}

export function encodeTransaction(transaction: AnyTransaction): string {
  const bytes = transaction instanceof Transaction ? transaction.serialize({ requireAllSignatures: false }) : transaction.serialize();
  return Buffer.from(bytes).toString("base64");
}

export function signatureOf(transaction: Transaction): string {
  const first = transaction.signatures[0]?.signature;
  if (!first) throw new Error("The wallet returned an unsigned transaction.");
  return toB58(first);
}

type Status = { err: unknown; confirmationStatus?: "processed" | "confirmed" | "finalized" } | null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends a fully signed transaction and waits until the network confirms it,
 * rejects it, or its blockhash expires. Re-sending is safe: a signature can
 * only land once.
 */
export async function sendAndConfirm(
  transaction: Transaction,
  lastValidBlockHeight: number,
  onStatus?: (status: "sent" | "confirming") => void,
): Promise<string> {
  const raw = Buffer.from(transaction.serialize()).toString("base64");
  const signature = await rpc<string>("sendTransaction", [raw, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }]);
  onStatus?.("sent");
  let lastSend = Date.now();
  for (;;) {
    await sleep(1500);
    onStatus?.("confirming");
    let status: Status = null;
    try {
      status = (await rpc<{ value: Status[] }>("getSignatureStatuses", [[signature]])).value[0];
    } catch {
      continue; // A failed status read says nothing about the transaction. Keep waiting.
    }
    if (status?.err) throw new Error("The network rejected the transaction. Nothing was created.");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
    if (!status) {
      let height = 0;
      try {
        height = await rpc<number>("getBlockHeight", [{ commitment: "confirmed" }]);
      } catch {
        continue;
      }
      if (height > lastValidBlockHeight) {
        // One last look, in case it landed in the final blocks.
        const final = (await rpc<{ value: Status[] }>("getSignatureStatuses", [[signature], { searchTransactionHistory: true }])).value[0];
        if (final && !final.err) return signature;
        throw new Error("The transaction expired before the network picked it up. Nothing was created and nothing was spent. Try again.");
      }
      if (Date.now() - lastSend > 4000) {
        lastSend = Date.now();
        rpc("sendTransaction", [raw, { encoding: "base64", skipPreflight: true, maxRetries: 0 }]).catch(() => {});
      }
    }
  }
}
