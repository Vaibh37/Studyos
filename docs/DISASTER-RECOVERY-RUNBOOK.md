# StudyOS disaster recovery runbook

This runbook covers **data recovery**, not application release rollback. See
[deployment and rollback](DEPLOYMENT-RUNBOOK.md) for the latter. A successful
deployment, healthy API, user JSON export or passing CI is not proof that
production data has a recoverable backup.

## 1. Inventory and evidence

Use the provider dashboards with read-only intent. Record a dated, private
operator checklist; do not put account identifiers, URIs, credentials, object
keys, screenshots containing user data, backups or personally identifiable
records in GitHub, CI artifacts or chat.

| System | Confirm before relying on recovery |
| --- | --- |
| MongoDB Atlas (study data) | Actual cluster tier, database/cluster mapping, backup enabled, most recent successful snapshot or protected logical backup, retention, restore destinations, access and encryption |
| MongoDB Atlas (social data) | Same checks; determine whether it shares the study cluster or has independent backup coverage |
| Cloudflare R2 | Correct bucket, private access, independent backup/copy destination, retention and lifecycle rules, recovery permission and latest verified object restore |
| Firebase Auth | Correct project, account recovery/export policy, access controls and UID-reconciliation plan |
| Account MCP (if enabled) | Auth0 issuer and client configuration, ChatGPT connector registration, intended rollout/scopes, and protected renewal configuration; see [account MCP guide](STUDYOS-ACCOUNT-MCP.md) |
| Vercel / Render | Repository source, environment variable names and protected configuration recovery; provider deployment rollback is separate from data restoration |

**Provider evidence is not yet confirmed by this repository.** Do not set a
recovery point objective (RPO, tolerable data loss) or recovery time objective
(RTO, tolerable downtime) as an achieved SLA without measuring a real authorized
restore. Record the backup timestamp, tested restore timestamp and elapsed time.

### Atlas

1. Open the [Atlas dashboard](https://cloud.mongodb.com/) and identify the
   production project's study and social databases using the operator's known
   connection configuration. Do not print connection strings or sample records.
2. Inspect each relevant cluster's tier and Backup page. Determine whether
   snapshots exist, when the latest usable snapshot completed and its retention.
3. A Free (M0) cluster must not be assumed to have snapshots. Atlas documents
   optional billed Free-cluster backup in private preview; Flex snapshots are
   automatic and dedicated clusters have different policies. Check the actual
   account. Do not upgrade or subscribe without the owner's separate approval.
4. If managed snapshots are unavailable, choose an operator-approved encrypted
   logical backup using the supported MongoDB Database Tools, scoped read-only
   credentials, private storage separate from the live service and restricted
   access to decryption keys. Keep source credentials out of command-line
   arguments, shell history, repository files and CI logs; use the supported
   local protected tools configuration or an interactive credential prompt.
   Verify both database scopes. A dump while writes continue is not necessarily
   point-in-time consistent, and sequential database dumps are not an atomic
   cross-database snapshot. Plan a consistent recovery point if needed.
5. Test the backup against a separate, empty, isolated MongoDB target with a
   compatible server/tool version and distinct credentials. Never restore over
   the live databases during a verification drill.

Official references: [Atlas backup choices](https://www.mongodb.com/docs/atlas/backup-restore-cluster/),
[Free-cluster backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/),
[MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/),
[restore examples](https://www.mongodb.com/docs/database-tools/mongorestore/mongorestore-examples/).

### R2 object storage

1. Open [Cloudflare](https://dash.cloudflare.com/) and locate the production R2
   bucket using the operator's known configuration. Inspect bucket settings,
   lifecycle/lock rules and independent backup configuration without listing,
   downloading or exposing user files.
2. R2's storage durability protects against infrastructure failures; it is not
   independent recovery from an accidental or authorized object deletion.
   Verify a separate, access-controlled backup with matching retention and
   encryption. Do not enable bucket locks, change expiration rules, make public
   buckets, or create broad API tokens merely to test recovery. Retention and
   deletion requirements must be reconciled before configuring protection.
3. With explicit approval, copy a **synthetic** test attachment to the designated
   isolated backup/restore bucket; compare its size and SHA-256 before and after
   recovery without using production user files. Verify retrieval through the
   isolated application using an authorized member and denial to a nonmember.
4. A MongoDB restore can contain attachment references whose bytes are missing;
   a bucket backup by itself does not restore message or membership metadata.
   Record the timestamps of both data sets and reconcile missing/orphan
   references safely before any cutover.

Official references: [R2 durability](https://developers.cloudflare.com/r2/reference/durability/),
[bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/),
[object lifecycle rules](https://developers.cloudflare.com/r2/buckets/object-lifecycles/).

## 2. Validate a restore safely

Keep a restore target isolated from the production Vercel frontend, Render
service, Firebase project, R2 bucket and outbound task/cleanup workers. Use
distinct credentials and do not start production-connected jobs or send real
notifications during a drill.

Check:

- Expected collections, document counts, relevant BSON types, compound, unique,
  partial, sparse and TTL indexes.
- Subject, task, note and session owner relationships; verified-focus and
  leaderboard receipt history.
- Private group owner/membership, member counts, reply and read-receipt links,
  deletion state and attachment metadata. Compare attachment bytes separately.
- Account identity and authorization: MongoDB data does not recreate Firebase
  accounts. Verify UID mappings against the authoritative identity system and
  reconcile accounts, messages and attachments deleted since the backup. Never
  resurrect deleted accounts or publish private data from a restored copy.
- Account MCP authorization, if configured: keep the isolated restore's account
  connector disabled until grant, pending consent, mutation approval and session
  renewal state have been reconciled with the authoritative identity and
  authorization history. A database snapshot can predate a disconnect, grant
  replacement or account deletion; do not treat restored authorization records
  as evidence of current permission. If current authorization cannot be
  established, keep account access disabled and require fresh explicit consent
  through an operator-reviewed recovery plan. Do not replay pending mutations or
  reuse recovered refresh credentials in a drill.
- In a separately configured synthetic rollout, verify scoped access, denial
  after disconnect or account deletion, and renewal only when enabled. The
  public planner must remain independent of the account connector. Never copy
  live connector credentials into the isolated environment.
- Application smoke and authenticated checks with synthetic accounts only;
  assess missing/inconsistent records before enabling writes.
- Record duration, backup age, applicable data scopes, failures and restore
  evidence without copying contents. Keep retained backups and encryption keys
  private and access-controlled.

## 3. Routine CI evidence (synthetic only)

The required security workflow runs `ops/verify-backup-restore.sh` inside its
disposable MongoDB service. The script refuses to run without the isolated-CI
marker, hardcodes loopback, generates empty, unique namespaces and restores only
the synthetic source namespace into a separate target. Never repoint it at
production or run it against a development database you intend to preserve.

The drill checks representative study/social BSON records, account-scoped
relationships, private group membership, message replies, read receipts,
attachment grant metadata, and index options including partial and sparse
indexes, expiry behavior configuration and uniqueness. It also proves a duplicate
membership is rejected after restore. It does **not** test actual provider backup
availability, actual Firebase/R2 recovery, restored MCP authorization or OAuth
provider configuration, application migration compatibility at all versions, or
production RPO/RTO.

Find PASS evidence in the [security workflow](https://github.com/Vaibh37/Studyos/actions/workflows/ip-ban-security-checks.yml)
step **Test backup and recovery on disposable MongoDB**.

## 4. Incident recovery is a separate decision

1. Identify the loss, correct source and affected records. Preserve evidence;
   avoid additional production writes if necessary via a reviewed incident plan.
2. Select a backup and independently verify its integrity and recoverability.
   Do not restore blindly: a stale backup can erase recent writes or revive
   deleted information.
3. Validate the isolated restore and identity/deletion/object reconciliation.
4. Prepare an incident-specific reviewed cutover or targeted recovery plan,
   including preservation of the current data, authorized operator, expected
   downtime and rollback. Obtain separate approval before affecting production.
5. Only after authorization, apply the plan and verify the real application and
   [production monitoring](PRODUCTION-MONITORING.md). Avoid unreviewed destructive
   restore commands, especially `mongorestore --drop`.

A verified provider backup and isolated restore report should be revisited
after meaningful schema or retention-policy changes.
