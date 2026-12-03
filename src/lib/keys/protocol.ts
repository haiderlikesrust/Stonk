import type {
  Attestation,
  IdentityLink,
  KeyCert,
  Keystore,
  LaunchPayload,
  LinkBody,
  SignedRevocation,
  SignedUpdate,
  UpdateBody,
} from "@/lib/pq/types";

/** Messages between the page and the key worker. Secrets only ever travel page -> worker (the passphrase), never back, except the recovery phrase when the person asks to see it. */
export type Ops = {
  create: { args: { passphrase: string }; result: { keystore: Keystore; identityKey: string; phrase: string } };
  restore: { args: { phrase: string; passphrase: string }; result: { keystore: Keystore; identityKey: string } };
  unlock: { args: { keystore: Keystore; passphrase: string }; result: { identityKey: string } };
  rewrap: { args: { passphrase: string }; result: { keystore: Keystore } };
  phrase: { args: Record<string, never>; result: { phrase: string } };
  lock: { args: Record<string, never>; result: Record<string, never> };
  status: { args: Record<string, never>; result: { identityKey: string | null; epochs: number[] } };
  prepare: { args: { epoch: number }; result: { epoch: number } };
  certify: { args: { epoch: number; issuedAt: string }; result: { keyCert: KeyCert } };
  link: { args: { wallet: string; issuedAt: string }; result: { body: LinkBody; identitySignature: string } };
  seal: {
    args: { payload: LaunchPayload; leaf: number; keyCert: KeyCert; link: IdentityLink };
    result: { attestation: Attestation };
  };
  update: { args: { body: UpdateBody; keyCert: KeyCert }; result: { update: SignedUpdate } };
  revoke: { args: { reason: string; issuedAt: string }; result: { revocation: SignedRevocation } };
};

export type Op = keyof Ops;

export type Progress =
  | { kind: "kdf"; fraction: number }
  | { kind: "tree"; done: number; total: number }
  | { kind: "algorithm"; algorithm: "wots" | "slhDsa" | "mlDsa65" | "falcon512"; phase: "start" | "done"; ms?: number };

export type Request = { id: number; op: Op; args: unknown };
export type Reply =
  | { id: number; kind: "result"; result: unknown }
  | { id: number; kind: "error"; message: string }
  | { id: number; kind: "progress"; progress: Progress };
