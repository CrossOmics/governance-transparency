// Fetches the live log, checks it against the pinned key and every published checkpoint,
// then records any new checkpoints. With --check it only verifies and writes nothing.
// Any failure exits non-zero and writes nothing, so a changed key or rewritten history
// shows up as a failed run instead of a new commit.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ANCHOR_EVENT, ROOT, SERVICE, canonical, checkCheckpoint, checkEvents, checkHistory, checkpointFile, importKey, merkleRoot, pretty, readCheckpoints, readJson } from "./lib.mjs";

const checkOnly = process.argv.includes("--check");

async function fetchJson(path) {
  const response = await fetch(new URL(path, SERVICE), { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}.`);
  return response.json();
}

const pinned = await readJson(join(ROOT, "trust-config.json"));
const live = await fetchJson("/api/community/v2/governance/trust-config");
if (canonical(live) !== canonical(pinned)) {
  throw new Error("The service's trust configuration differs from the pinned trust-config.json. " +
    "This is expected only after an announced key rotation; otherwise treat it as a possible key substitution.");
}
const key = await importKey(pinned);

const proof = await fetchJson(`/api/community/v2/governance/events/${ANCHOR_EVENT}/proof`);
const { events, checkpoint: latest, previousCheckpoint } = proof;
if (canonical(proof.trust) !== canonical(pinned)) throw new Error("The evidence package names a different trust configuration.");
if (!Array.isArray(events) || events.length !== latest.body.treeSize) throw new Error("The evidence package does not cover the latest checkpoint.");

await checkEvents(events, pinned, key);
await checkCheckpoint(latest, pinned, key);
if (latest.body.lastEventHash !== events.at(-1).hash || latest.body.stateHash !== events.at(-1).body.afterStateHash || await merkleRoot(events) !== latest.body.rootHash) {
  throw new Error("The latest checkpoint does not match the events the service returned.");
}

// Append-only: every checkpoint already published here must still describe a prefix of the live log.
const stored = await readCheckpoints();
for (const checkpoint of stored) {
  const size = checkpoint.body.treeSize;
  if (size > events.length) throw new Error(`The live log has ${events.length} events but checkpoint ${size} was published here: history was rolled back.`);
  if (await merkleRoot(events.slice(0, size)) !== checkpoint.body.rootHash) {
    throw new Error(`The live log no longer matches published checkpoint ${size}: history was rewritten.`);
  }
}

const known = new Set(stored.map(c => c.body.treeSize));
const additions = [previousCheckpoint, latest].filter(c => c && !known.has(c.body.treeSize));
for (const checkpoint of additions) {
  await checkCheckpoint(checkpoint, pinned, key);
  if (await merkleRoot(events.slice(0, checkpoint.body.treeSize)) !== checkpoint.body.rootHash) throw new Error(`Checkpoint ${checkpoint.body.treeSize} does not match the log.`);
}
const history = [...stored, ...additions].sort((a, b) => a.body.treeSize - b.body.treeSize);
const links = await checkHistory(history, pinned, key);

console.log(`Key ${pinned.keyId} matches the pinned configuration.`);
console.log(`${events.length} events verified; latest checkpoint ${latest.body.treeSize} root ${latest.body.rootHash}.`);
console.log(`${stored.length} published checkpoints still match the live log; ${links} signed links between consecutive checkpoints.`);

if (checkOnly) {
  if (additions.length) console.log(`Not recorded (--check): checkpoint ${additions.map(c => c.body.treeSize).join(", ")}.`);
  process.exit(0);
}

const statusPath = join(ROOT, "status.json");
const previousStatus = await readJson(statusPath).catch(() => null);
const now = new Date().toISOString();
const stale = !previousStatus || Date.parse(now) - Date.parse(previousStatus.checkedAt) > 25 * 86_400_000;
for (const checkpoint of additions) await writeFile(checkpointFile(checkpoint.body.treeSize), pretty(checkpoint));
if (additions.length || stale || previousStatus.treeSize !== latest.body.treeSize) {
  // Refreshed at least monthly so the scheduled workflow stays active while the log is quiet.
  await writeFile(statusPath, pretty({ checkedAt: now, service: SERVICE, logId: pinned.logId, keyId: pinned.keyId, treeSize: latest.body.treeSize, rootHash: latest.body.rootHash, checkpoints: history.length }));
}
console.log(additions.length ? `Recorded checkpoint ${additions.map(c => c.body.treeSize).join(", ")}.` : "No new checkpoints.");
