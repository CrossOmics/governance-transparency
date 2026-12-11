# CrossOmics governance transparency

This repository keeps an independent copy of the [CrossOmics](https://www.cross-omics.com/community/governance) public governance log's trust configuration and signed checkpoints. You can use it to check that the log has not been rewritten, and that its signing key has not been quietly swapped.

Every maintainer invitation, approval, recommendation and policy change on CrossOmics is recorded as an event in a hash-chained log. After each change, the service signs a **checkpoint**: the number of events so far and the Merkle root over all of them. Each checkpoint also commits to the hash of the one before it.

The website lets anyone download an event's evidence package and check it in the browser. That check uses the service's own key, so it cannot detect the operator substituting a different key, or rewriting history and signing it again. This repository is a record kept outside the service, with Git history that anyone can audit.

## Contents

| Path | What it is |
| --- | --- |
| `trust-config.json` | The log ID and Ed25519 public key that checkpoints are verified against. It was pinned when this repository was created and changes only through a reviewed commit. |
| `checkpoints/000001.json` … | Every signed checkpoint, one file per log size. |
| `status.json` | When the log was last checked, and its size and root hash at that time. |
| `scripts/` | Dependency-free Node.js (22+) scripts that do the checks below. |

## What is checked

A [workflow](.github/workflows/record.yml) runs every six hours. It does nothing but read from the service:

1. It fetches the service's trust configuration and requires it to be byte-for-byte identical to `trust-config.json`.
2. It fetches the full event list up to the latest checkpoint. Every event's hash is recomputed, its Ed25519 signature checked, and the sequence and hash chain must be unbroken.
3. It checks the latest checkpoint's signature and rebuilds its Merkle root from the events.
4. Every checkpoint already in `checkpoints/` must still match the corresponding prefix of the live log. If the service returns fewer events than a published checkpoint, or different ones, the run fails. That is a rollback or a rewrite.
5. New checkpoints are committed only after all of the above pass. A failed run commits nothing, so a key change or a history rewrite shows up as a red run, not as new data.

## Check it yourself

```bash
git clone https://github.com/CrossOmics/governance-transparency
cd governance-transparency
node scripts/verify.mjs           # offline: signatures and links between the published checkpoints
node scripts/update.mjs --check   # online: the live service against everything published here
```

Neither command needs credentials or installs anything.

To check a single event, open it on the CrossOmics website and paste the contents of `trust-config.json` into **Trusted configuration JSON** before running **Check evidence**. The *Public key match* row then shows **Passed** against this pinned key, instead of *Not pinned*.

You can also compare a checkpoint from an evidence package you downloaded with the file of the same size here. The root hashes must be equal.

## What this does not establish

- **This copy is not run by a separate party.** The CrossOmics organization runs both the service and this repository. What it adds is a public, timestamped Git history that the service cannot change without the change being visible. Anyone can fork the repository and run the workflow themselves to become an independent witness.
- Signatures are the service's. They do not prove that a particular person approved an action, or that every governance rule was followed.
- The service could still show a different log to different readers between checks. Comparing your own evidence package with this repository detects that.
- No blockchain anchoring or third-party timestamping is used.

## Key rotation

If CrossOmics rotates its signing key, the workflow fails at step 1 until `trust-config.json` is updated. That update must be its own commit, explaining the rotation and linking to the public announcement. Treat any key change without one as a possible key substitution.
