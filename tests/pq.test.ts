import { describe, expect, it } from "vitest";
import { canonicalize, signingBytes } from "@/lib/pq/canonical";
import { fromB64, toB64, utf8 } from "@/lib/pq/bytes";
import { wotsBuildTree, wotsRoot, wotsSign, wotsVerify, WOTS_SIG_BYTES } from "@/lib/pq/wots";
import { generateMasterSeed, identityKeyHex, phraseToSeed, seedToPhrase, deriveEpochKeys } from "@/lib/pq/keys";
import { decryptSeed, encryptSeed } from "@/lib/pq/keystore";
import { signRevocation, signUpdate } from "@/lib/pq/sign";
import { verifyAttestation, verifyKeyCert, verifyLink, verifyRevocation, verifySignedUpdate } from "@/lib/pq/verify";
import { makeIdentity, makeWallet, seedOf } from "./helpers";

describe("canonical JSON", () => {
  it("sorts keys and strips whitespace", () => {
    expect(canonicalize({ b: 1, a: [true, null, "x"], c: { z: "é", y: -3 } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":-3,"z":"é"}}',
    );
  });
  it("rejects floats, undefined and class instances", () => {
    expect(() => canonicalize({ a: 1.5 })).toThrow();
    expect(() => canonicalize({ a: undefined })).toThrow();
    expect(() => canonicalize(new Date())).toThrow();
  });
  it("separates message kinds", () => {
    expect(signingBytes("launch", { a: 1 })).not.toEqual(signingBytes("update", { a: 1 }));
  });
});

describe("WOTS+ Merkle", () => {
  const sk = seedOf(1);
  const pubSeed = seedOf(2);
  const tree = wotsBuildTree(sk, pubSeed, 4);
  const pub = { root: wotsRoot(tree), pubSeed, height: 4 };

  it("signs and verifies with every leaf", () => {
    for (let leaf = 0; leaf < 16; leaf++) {
      const message = utf8(`message ${leaf}`);
      const signature = wotsSign(sk, pubSeed, tree, leaf, message);
      expect(signature.sig.length).toBe(WOTS_SIG_BYTES);
      expect(wotsVerify(pub, message, signature)).toBe(true);
    }
  });
  it("rejects a changed message, leaf, signature byte or auth path", () => {
    const message = utf8("launch");
    const signature = wotsSign(sk, pubSeed, tree, 5, message);
    expect(wotsVerify(pub, utf8("launcH"), signature)).toBe(false);
    expect(wotsVerify(pub, message, { ...signature, leaf: 4 })).toBe(false);
    const sig = signature.sig.slice();
    sig[100] ^= 1;
    expect(wotsVerify(pub, message, { ...signature, sig })).toBe(false);
    const authPath = signature.authPath.slice();
    authPath[0] ^= 1;
    expect(wotsVerify(pub, message, { ...signature, authPath })).toBe(false);
  });
  it("rejects a signature made under another tree", () => {
    const other = wotsBuildTree(seedOf(3), pubSeed, 4);
    const message = utf8("launch");
    expect(wotsVerify(pub, message, wotsSign(seedOf(3), pubSeed, other, 0, message))).toBe(false);
  });
  it("refuses a leaf past the end of the tree", () => {
    expect(() => wotsSign(sk, pubSeed, tree, 16, utf8("x"))).toThrow(/used up/);
  });
  it("is deterministic for the same seeds", () => {
    expect(wotsRoot(wotsBuildTree(sk, pubSeed, 4))).toEqual(pub.root);
  });
});

describe("identity keys", () => {
  it("round-trips the recovery phrase", () => {
    const seed = generateMasterSeed();
    const phrase = seedToPhrase(seed);
    expect(phrase.split(" ")).toHaveLength(24);
    expect(phraseToSeed(`  ${phrase.toUpperCase()} `)).toEqual(seed);
    expect(() => phraseToSeed("abandon ".repeat(24))).toThrow();
  });
  it("derives different launch keys per epoch", () => {
    const a = deriveEpochKeys(seedOf(9), 0);
    const b = deriveEpochKeys(seedOf(9), 1);
    expect(a.mlDsa.publicKey).not.toEqual(b.mlDsa.publicKey);
    expect(a.falcon.publicKey).not.toEqual(b.falcon.publicKey);
    expect(a.wotsSkSeed).not.toEqual(b.wotsSkSeed);
  });
  it("encrypts the seed with a passphrase", async () => {
    const seed = seedOf(11);
    const keystore = await encryptSeed(seed, "correct horse battery");
    expect(keystore.identityKey).toBe(identityKeyHex(seed));
    expect(JSON.stringify(keystore)).not.toContain(toB64(seed));
    expect(await decryptSeed(keystore, "correct horse battery")).toEqual(seed);
    await expect(decryptSeed(keystore, "wrong horse battery")).rejects.toThrow("Wrong passphrase");
    await expect(encryptSeed(seed, "short")).rejects.toThrow();
  });
});

describe("launch attestation", () => {
  const id = makeIdentity(21, 31);

  it("verifies all four signatures, the key certificate and the wallet link", () => {
    const attestation = id.seal();
    const result = verifyAttestation(attestation);
    expect(result.steps.map((s) => [s.id, s.ok])).toEqual([
      ["format", true], ["keycert", true], ["wots", true], ["slhDsa", true],
      ["mlDsa65", true], ["falcon512", true], ["link", true],
    ]);
    expect(result.ok).toBe(true);
    expect(verifyKeyCert(id.keyCert)).toBe(true);
    expect(verifyLink(id.link)).toBe(true);
  });

  it("survives a JSON round trip", () => {
    const attestation = JSON.parse(JSON.stringify(id.seal()));
    expect(verifyAttestation(attestation).ok).toBe(true);
  });

  it("fails every signature when the payload changes", () => {
    const attestation = id.seal();
    const tampered = { ...attestation, payload: { ...attestation.payload, name: "Signet Coin 2" } };
    const failed = verifyAttestation(tampered).steps.filter((s) => !s.ok).map((s) => s.id);
    expect(failed).toEqual(["wots", "slhDsa", "mlDsa65", "falcon512"]);
  });

  it("fails only the algorithm whose signature is damaged", () => {
    const attestation = id.seal();
    for (const algorithm of ["slhDsa", "mlDsa65", "falcon512"] as const) {
      const bytes = fromB64(attestation.signatures[algorithm]);
      bytes[bytes.length - 20] ^= 1;
      const damaged = { ...attestation, signatures: { ...attestation.signatures, [algorithm]: toB64(bytes) } };
      const result = verifyAttestation(damaged);
      expect(result.ok).toBe(false);
      expect(result.steps.filter((s) => !s.ok).map((s) => s.id)).toEqual([algorithm]);
    }
  });

  it("rejects launch keys the master key did not certify", () => {
    const other = makeIdentity(22, 32);
    const attestation = id.seal();
    const swapped = { ...attestation, keyCert: { ...attestation.keyCert, signature: other.keyCert.signature } };
    expect(verifyAttestation(swapped).steps.find((s) => s.id === "keycert")?.ok).toBe(false);
  });

  it("rejects a creator that is not the linked wallet", () => {
    const attestation = id.seal();
    const stranger = makeWallet(77).address;
    const forged = { ...attestation, payload: { ...attestation.payload, creator: stranger } };
    const result = verifyAttestation(forged);
    expect(result.ok).toBe(false);
    expect(result.steps[0]).toMatchObject({ id: "format", ok: false });
  });

  it("rejects a wallet link signed by a different wallet", () => {
    const other = makeIdentity(21, 33);
    const attestation = id.seal();
    const forged = { ...attestation, link: { ...attestation.link, walletSignature: other.link.walletSignature } };
    expect(verifyAttestation(forged).steps.find((s) => s.id === "link")?.ok).toBe(false);
  });

  it("rejects unknown fields and malformed input without throwing", () => {
    const attestation = id.seal();
    expect(verifyAttestation({ ...attestation, extra: 1 } as never).ok).toBe(false);
    expect(verifyAttestation({} as never).ok).toBe(false);
    expect(verifyAttestation(null as never).ok).toBe(false);
  });
});

describe("updates and revocation", () => {
  const id = makeIdentity(21, 31);
  it("verifies a signed creator update", () => {
    const update = signUpdate(id.seed, id.material.keys, {
      v: 1, type: "sigil.update", mint: makeWallet(200).address, identityKey: id.keyCert.body.identityKey,
      epoch: 0, title: "Listing", text: "We are live.", timestamp: new Date().toISOString(),
    }, id.keyCert);
    expect(verifySignedUpdate(update)).toBe(true);
    expect(verifySignedUpdate({ ...update, body: { ...update.body, text: "We are dead." } })).toBe(false);
  });
  it("verifies a revocation only from the master key", () => {
    const revocation = signRevocation(id.seed, "Key exposed", new Date().toISOString());
    expect(verifyRevocation(revocation)).toBe(true);
    const forged = signRevocation(seedOf(99), "Key exposed", revocation.body.issuedAt);
    expect(verifyRevocation({ body: revocation.body, signature: forged.signature })).toBe(false);
  });
});
