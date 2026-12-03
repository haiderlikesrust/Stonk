/**
 * Every document Sigil signs or stores. Binary values are base64 unless the
 * field comment says hex. Hashes and the identity key are lowercase hex.
 */

export const SIGIL_NETWORK = "solana-mainnet" as const;
export const WOTS_TREE_HEIGHT = 10; // 1,024 one-time launch signatures per key epoch

export const LAUNCH_MODES = ["standard", "holder-rewards", "community"] as const;
export type LaunchMode = (typeof LAUNCH_MODES)[number];

/** The master key's statement of which launch keys are current. */
export type KeyCertBody = {
  v: 1;
  type: "sigil.keycert";
  /** SLH-DSA-SHA2-128s public key, hex. This is the identity. */
  identityKey: string;
  /** Starts at 0 and goes up by one on every rotation. */
  epoch: number;
  keys: {
    mlDsa65: string;
    falcon512: string;
    wots: { root: string; pubSeed: string; height: number }; // root and pubSeed are hex
  };
  issuedAt: string;
};

export type KeyCert = {
  body: KeyCertBody;
  /** SLH-DSA signature by identityKey. */
  signature: string;
};

/** Wallet and post-quantum identity, each vouching for the other. */
export type LinkBody = {
  v: 1;
  type: "sigil.link";
  wallet: string;
  identityKey: string;
  issuedAt: string;
};

export type IdentityLink = {
  body: LinkBody;
  /** SLH-DSA signature by identityKey over the link body. */
  identitySignature: string;
  /** Ed25519 signature by the wallet over `linkMessage(body)`. */
  walletSignature: string;
};

/** What a seal commits to. */
export type LaunchPayload = {
  v: 1;
  type: "sigil.launch";
  network: typeof SIGIL_NETWORK;
  mint: string;
  creator: string;
  name: string;
  ticker: string;
  /** SHA-256 of the exact image bytes, hex. */
  imageHash: string;
  mode: LaunchMode;
  quote: { mint: string; symbol: string };
  timestamp: string;
  identityKey: string;
  epoch: number;
};

export type LaunchSignatures = {
  wots: { leaf: number; sig: string; authPath: string };
  slhDsa: string;
  mlDsa65: string;
  falcon512: string;
};

/** Self-contained proof: everything needed to verify it offline is inside. */
export type Attestation = {
  v: 1;
  type: "sigil.attestation";
  payload: LaunchPayload;
  signatures: LaunchSignatures;
  keyCert: KeyCert;
  link: IdentityLink;
};

export type UpdateBody = {
  v: 1;
  type: "sigil.update";
  mint: string;
  identityKey: string;
  epoch: number;
  title: string;
  text: string;
  timestamp: string;
};

/** A creator announcement, signed by one hash-based and one lattice key. */
export type SignedUpdate = {
  body: UpdateBody;
  signatures: { slhDsa: string; mlDsa65: string };
  keyCert: KeyCert;
};

export type RevokeBody = {
  v: 1;
  type: "sigil.revoke";
  identityKey: string;
  reason: string;
  issuedAt: string;
};

export type SignedRevocation = {
  body: RevokeBody;
  signature: string;
};

/** Encrypted master seed as kept in the browser and in the recovery file. */
export type Keystore = {
  v: 1;
  type: "sigil.keystore";
  identityKey: string;
  createdAt: string;
  kdf: { name: "scrypt"; N: number; r: number; p: number; dkLen: 32; salt: string };
  cipher: { name: "AES-256-GCM"; iv: string; ciphertext: string };
};

export const ALGORITHMS = {
  wots: { name: "WOTS+ / Merkle", family: "Hash-based", detail: "SHA-256, one-time keys under a Merkle root" },
  slhDsa: { name: "SLH-DSA-128s", family: "Hash-based", detail: "FIPS 205, stateless" },
  mlDsa65: { name: "ML-DSA-65", family: "Lattice", detail: "FIPS 204, module lattices" },
  falcon512: { name: "Falcon-512", family: "Lattice", detail: "NTRU lattices" },
} as const;

export type AlgorithmId = keyof typeof ALGORITHMS;
