import type { Keypair } from "@solana/web3.js";
import { api, ApiError, post, sf } from "./api";
import { decodeTransaction, encodeTransaction, inspectLaunchTransaction, requiredSigners, sendAndConfirm, type AnyTransaction } from "./solana";
import { dropPendingSeal, savePendingSeal } from "@/lib/keys/storage";
import type { Attestation, LaunchMode } from "@/lib/pq/types";
import type { Transaction } from "@solana/web3.js";

export type Pinned = { imageHash: string; imageCid: string; imageUri: string; metadataCid: string; metadataUri: string; local: boolean; store?: "pinata" | "database" | "local-stand-in" };

export type LaunchDetails = {
  name: string; symbol: string; description: string; image: File;
  website: string; twitter: string; telegram: string;
};

/** Stores the image and the metadata JSON. Returns the metadata link the mint will carry. */
export async function pinLaunchFiles(details: LaunchDetails): Promise<Pinned> {
  const form = new FormData();
  form.set("image", details.image);
  form.set("name", details.name);
  form.set("symbol", details.symbol);
  form.set("description", details.description);
  for (const key of ["website", "twitter", "telegram"] as const) if (details[key]) form.set(key, details[key]);
  return api<Pinned>("/api/ipfs/pin", { method: "POST", body: form });
}

export type BuiltLaunch = {
  transaction: string; blockhash: string; lastValidBlockHeight: number; mint: string; pool: string;
  platformKey: string; taxBps: number; raise: { units: number }; marketCap: { startUsd: number; graduationUsd: number };
  simulation: { ok: boolean; message: string | null; logs: string[] } | null;
};

export type LaunchRequest = {
  creator: string; mint: string; quoteMint: string; name: string; symbol: string; uri: string;
  mode: LaunchMode; taxBps?: number; curve: "default" | "thick"; priorityMicroLamports?: number;
};

export const buildLaunch = (request: LaunchRequest) => post<BuiltLaunch>("/api/launch/build", request);

type Signer = <T extends AnyTransaction>(transaction: T) => Promise<T>;

/**
 * Wallet signs first, then the new mint key (wallets may add their own guard
 * instructions, which would invalidate a signature made before theirs).
 */
export async function signAndSendLaunch(
  built: BuiltLaunch,
  creator: string,
  mintKeypair: Keypair,
  signTransaction: Signer,
  onStatus: (status: "wallet" | "sent" | "confirming") => void,
): Promise<string> {
  const transaction = inspectLaunchTransaction(built.transaction, { creator, mint: mintKeypair.publicKey.toBase58() });
  onStatus("wallet");
  const signed = (await signTransaction(transaction)) as Transaction;
  signed.partialSign(mintKeypair);
  return sendAndConfirm(signed, built.lastValidBlockHeight, onStatus);
}

/**
 * Tells Sigil a launch landed, so the coin is listed. Sigil checks the chain
 * itself; if this never gets through, its own sweep still finds the mint.
 */
export async function reportLaunch(mint: string, signature: string | null): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await post("/api/launch/confirm", { mint, signature });
      return true;
    } catch (error) {
      // 409: the RPC has not seen the mint yet. 429 and 503: try again shortly.
      if (!(error instanceof ApiError) || ![409, 429, 503].includes(error.status)) return false;
      await sleep(1500 * (attempt + 1));
    }
  }
  return false;
}

/** Registers a launch made through StonkFun's paid path. StonkFun must confirm the mint and creator. */
export const reportLegacyLaunch = (mint: string, creator: string, paymentSignature: string) =>
  post("/api/launch/confirm", { mint, creator, paymentSignature });

/** Files a signed seal in the transparency log. Safe to repeat. */
export async function publishSeal(attestation: Attestation, signature: string | null): Promise<{ seq: number | null; ipfsCid: string | null }> {
  savePendingSeal({ attestation, signature, savedAt: new Date().toISOString() });
  await reportLaunch(attestation.payload.mint, signature);
  try {
    const result = await post<{ entry: { seq: number }; ipfsCid: string | null }>("/api/log/attest", { attestation });
    dropPendingSeal(attestation.payload.mint);
    return { seq: result.entry.seq, ipfsCid: result.ipfsCid };
  } catch (error) {
    if (error instanceof ApiError && error.code === "already_sealed") {
      dropPendingSeal(attestation.payload.mint);
      return { seq: null, ipfsCid: null };
    }
    // Anything the log will never accept is dropped; anything temporary stays queued for a retry.
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
      dropPendingSeal(attestation.payload.mint);
    }
    throw error;
  }
}

/* ---------- Legacy path: StonkFun builds and lands the launch; you pay one transaction. ---------- */
/* StonkFun has this path switched off at the time of writing (it answers 503), so it is used only
   when GET /stats reports paidLaunchesEnabled and LaunchLab is off. */

type Prepared = { signedQuote: string; paymentTransaction: string; payment?: { lamports?: number } };
type LegacyStatus = { status?: string; mint?: string; launch?: { mint?: string }; token?: { mint?: string }; paymentSignature?: string };

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the image file."));
    reader.readAsDataURL(file);
  });

const mintOf = (status: LegacyStatus) => status.mint ?? status.launch?.mint ?? status.token?.mint ?? null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function legacyLaunch(
  input: { creator: string; quoteMint: string; details: LaunchDetails; mode: LaunchMode; taxBps?: number },
  signTransaction: Signer,
  onStatus: (status: "preparing" | "wallet" | "submitted" | "processing") => void,
): Promise<{ mint: string; paymentSignature: string | null }> {
  if (input.mode === "community") throw new Error("Community Mode launches go through LaunchLab, which is switched off right now.");
  onStatus("preparing");
  const logo = await fileToDataUrl(input.details.image);
  const prepared = await post<Prepared>(sf("v1", "launches/prepare"), {
    creatorWallet: input.creator,
    quoteMint: input.quoteMint,
    name: input.details.name,
    symbol: input.details.symbol,
    logo,
    mode: input.mode === "standard" ? "standard" : "reward",
    ...(input.mode === "standard" ? {} : { rewardTaxBps: input.taxBps }),
    ...(input.details.website ? { website: input.details.website } : {}),
    ...(input.details.twitter ? { twitter: input.details.twitter } : {}),
    ...(input.details.telegram ? { telegram: input.details.telegram } : {}),
  });
  const payment = decodeTransaction(prepared.paymentTransaction);
  if (requiredSigners(payment).some((signer) => signer !== input.creator)) {
    throw new Error("The payment transaction asks for signatures other than yours. Not signing.");
  }
  onStatus("wallet");
  const signed = await signTransaction(payment);
  onStatus("submitted");
  // After this point the payment may have landed: never prepare or pay again, only poll.
  let status = await post<LegacyStatus>(sf("v1", "launches/submit"), {
    signedQuote: prepared.signedQuote,
    signedTransaction: encodeTransaction(signed),
    logo,
  });
  const paymentSignature = status.paymentSignature ?? null;
  for (let attempt = 0; attempt < 90 && status.status !== "completed"; attempt += 1) {
    if (status.status === "failed") throw new Error("StonkFun could not complete this launch. Do not pay again: contact StonkFun with your payment signature.");
    if (!paymentSignature) break;
    onStatus("processing");
    await sleep(2500);
    try {
      status = await api<LegacyStatus>(sf("v1", `launches/${paymentSignature}`));
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 429 && error.status < 500)) throw error;
    }
  }
  const mint = mintOf(status);
  if (!mint) throw new Error("StonkFun accepted the payment but has not reported the mint yet. Do not pay again: check your wallet's recent launches on StonkFun.");
  return { mint, paymentSignature };
}
