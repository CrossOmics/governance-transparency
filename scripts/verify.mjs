// Offline check of this repository: every published checkpoint is signed by the pinned key,
// sizes only grow, and consecutive checkpoints are linked by their signed predecessor hash.
// To also compare against the live service, run `node scripts/update.mjs --check`.
import { join } from "node:path";
import { ROOT, checkHistory, importKey, readCheckpoints, readJson } from "./lib.mjs";

const trust = await readJson(join(ROOT, "trust-config.json"));
const key = await importKey(trust);
const checkpoints = await readCheckpoints();
if (!checkpoints.length) throw new Error("No checkpoints are published.");
const links = await checkHistory(checkpoints, trust, key);
const latest = checkpoints.at(-1).body;
console.log(`${checkpoints.length} checkpoints signed by ${trust.keyId}; ${links} of ${checkpoints.length - 1} consecutive pairs are linked.`);
console.log(`Latest: checkpoint ${latest.treeSize}, root ${latest.rootHash}, recorded ${latest.recordedAt}.`);
