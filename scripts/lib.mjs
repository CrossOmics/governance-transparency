// Verification primitives for the CrossOmics governance log. No dependencies: Node 22+ only.
// These mirror the formats the service signs; see README.md for what each check establishes.
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export const SERVICE = process.env.CROSSOMICS_URL ?? "https://www.cross-omics.com";
/** The first event of the log. Its proof package carries every event up to the latest checkpoint. */
export const ANCHOR_EVENT = "e673e22237270dc673c0f22cfeddb0a4a5f969bf137c48951084309044ecdb54";
export const ROOT = new URL("..", import.meta.url).pathname;

const EVENT_DOMAIN = "crossomics-governance-event-v1\n";
const CHECKPOINT_DOMAIN = "crossomics-governance-checkpoint-v1\n";
const CHECKPOINT_HASH_DOMAIN = "crossomics-governance-checkpoint-hash-v1\n";

/** Canonical JSON: sorted object keys, no whitespace, finite numbers, well-formed Unicode. */
export function canonical(value) {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") { if (!Number.isFinite(value)) throw new Error("Non-finite number."); return JSON.stringify(value); }
  if (typeof value === "string") {
    if (!value.isWellFormed()) throw new Error("Invalid Unicode.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error("Invalid JSON object.");
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  }
  throw new Error("Value is not JSON.");
}

const encode = text => new TextEncoder().encode(text);
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const fromHex = hex => { if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("Invalid hash."); return Uint8Array.from(hex.match(/../g), b => parseInt(b, 16)); };
export async function sha256(bytes) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
}

/** Merkle root over canonical signed events (hash, signature and body): leaf 0x00 || event, node 0x01 || left || right. */
export async function merkleRoot(events) {
  if (!events.length) return sha256(new Uint8Array());
  if (events.length === 1) return sha256(concat(new Uint8Array([0]), encode(canonical(events[0]))));
  let split = 1; while (split * 2 < events.length) split *= 2;
  return sha256(concat(new Uint8Array([1]), fromHex(await merkleRoot(events.slice(0, split))), fromHex(await merkleRoot(events.slice(split)))));
}

export const checkpointHash = checkpoint => sha256(encode(CHECKPOINT_HASH_DOMAIN + canonical(checkpoint)));
export const eventHash = event => sha256(encode(EVENT_DOMAIN + canonical(event.body)));

export async function importKey(trust) {
  if (trust.signatureType !== "service" || trust.publicKey?.crv !== "Ed25519") throw new Error("Unsupported trust configuration.");
  return crypto.subtle.importKey("jwk", trust.publicKey, { name: "Ed25519" }, false, ["verify"]);
}
async function verifySignature(key, domain, body, signature) {
  return crypto.subtle.verify("Ed25519", key, Buffer.from(signature, "base64"), encode(domain + canonical(body)));
}

/** Signature, log and key identity of one checkpoint. */
export async function checkCheckpoint(checkpoint, trust, key) {
  const { body } = checkpoint;
  if (body.logId !== trust.logId || body.keyId !== trust.keyId) throw new Error(`Checkpoint ${body.treeSize} names a different log or key.`);
  if (!Number.isInteger(body.treeSize) || body.treeSize < 1) throw new Error("Checkpoint has an invalid tree size.");
  if (!await verifySignature(key, CHECKPOINT_DOMAIN, body, checkpoint.signature)) throw new Error(`Checkpoint ${body.treeSize} signature is invalid.`);
}

/** Every event: recomputed hash, Ed25519 signature, consecutive sequence and hash chain. */
export async function checkEvents(events, trust, key) {
  for (const [i, event] of events.entries()) {
    const { body } = event;
    if (body.logId !== trust.logId || body.sequence !== i + 1) throw new Error(`Event ${i + 1} is out of sequence or from another log.`);
    if (body.previousEventHash !== (i ? events[i - 1].hash : "0".repeat(64))) throw new Error(`Event ${i + 1} breaks the hash chain.`);
    if (await eventHash(event) !== event.hash) throw new Error(`Event ${i + 1} does not match its recorded hash.`);
    if (!await verifySignature(key, EVENT_DOMAIN, body, event.signature)) throw new Error(`Event ${i + 1} signature is invalid.`);
  }
}

/**
 * Checks stored checkpoints against each other: signatures, strictly increasing sizes,
 * and, where two sizes are adjacent in the published history, the signed link between them.
 */
export async function checkHistory(checkpoints, trust, key) {
  let links = 0;
  for (const [i, checkpoint] of checkpoints.entries()) {
    await checkCheckpoint(checkpoint, trust, key);
    const previous = checkpoints[i - 1];
    if (!previous) { if (checkpoint.body.treeSize === 1 && checkpoint.body.previousCheckpointHash !== null) throw new Error("The first checkpoint must not name a predecessor."); continue; }
    if (checkpoint.body.treeSize <= previous.body.treeSize) throw new Error("Checkpoint sizes must increase.");
    if (checkpoint.body.previousCheckpointHash === await checkpointHash(previous)) links++;
    else if (checkpoint.body.treeSize === previous.body.treeSize + 1) throw new Error(`Checkpoint ${checkpoint.body.treeSize} does not link to checkpoint ${previous.body.treeSize}.`);
  }
  return links;
}

export async function readJson(path) { return JSON.parse(await readFile(path, "utf8")); }
export async function readCheckpoints() {
  const dir = join(ROOT, "checkpoints");
  const files = (await readdir(dir)).filter(name => /^\d+\.json$/.test(name)).sort();
  const checkpoints = await Promise.all(files.map(name => readJson(join(dir, name))));
  checkpoints.forEach((checkpoint, i) => { if (`${String(checkpoint.body.treeSize).padStart(6, "0")}.json` !== files[i]) throw new Error(`${files[i]} holds checkpoint ${checkpoint.body.treeSize}.`); });
  return checkpoints;
}
export const checkpointFile = size => join(ROOT, "checkpoints", `${String(size).padStart(6, "0")}.json`);
export const pretty = value => JSON.stringify(value, null, 2) + "\n";
