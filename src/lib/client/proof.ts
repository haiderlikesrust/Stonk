import type { Attestation } from "@/lib/pq/types";

/** What the public API returns for one attestation of a mint. */
export type LoggedAttestation = {
  seq: number; entryHash: string; prevHash: string; bodyHash: string; loggedAt: string;
  creatorStatus: "pending" | "match" | "mismatch"; identityStatus: "active" | "revoked"; counts: boolean;
  docHash: string | null; ipfsCid: string | null; ipfsUrl: string | null;
  /** Where `ipfsUrl` points: an IPFS gateway, or this site for proofs it holds itself. */
  proofStore?: "ipfs" | "site" | null;
  attestation: Attestation;
};

/** The downloadable proof file: the signed attestation plus where it sits in the log. */
export type ProofFile = {
  v: 1;
  type: "sigil.proof";
  attestation: Attestation;
  log: { seq: number; entryHash: string; prevHash: string; bodyHash: string; createdAt: string; ipfsCid: string | null } | null;
};

export function proofFile(logged: LoggedAttestation): ProofFile {
  return {
    v: 1,
    type: "sigil.proof",
    attestation: logged.attestation,
    log: {
      seq: logged.seq, entryHash: logged.entryHash, prevHash: logged.prevHash, bodyHash: logged.bodyHash,
      createdAt: logged.loggedAt, ipfsCid: logged.ipfsCid,
    },
  };
}

/** Accepts a proof file or a bare attestation, as pasted or uploaded. */
export function parseProof(text: string): { attestation: Attestation; log: ProofFile["log"] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("This is not JSON. Paste the whole proof file.");
  }
  const record = value as { type?: string; attestation?: Attestation; log?: ProofFile["log"] };
  if (record?.type === "sigil.proof" && record.attestation) return { attestation: record.attestation, log: record.log ?? null };
  if (record?.type === "sigil.attestation") return { attestation: value as Attestation, log: null };
  throw new Error("This is not a Sigil proof file or attestation.");
}
