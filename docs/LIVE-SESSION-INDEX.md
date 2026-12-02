# Live session uniqueness

`LiveSession` must have at most one document for each Firebase user, including
when the user starts sessions from different groups or tabs. The model declares
one unique index on `{ userId: 1 }`, with MongoDB's existing name `userId_1`.
The ordinary `groupId_1` lookup index remains unchanged.

Earlier versions declared both an ordinary and a unique index with the same
key and generated name. In an empty database this could leave only the ordinary
index and fail model initialization with `IndexKeySpecsConflict` (code 86).
Removing the duplicate declaration fixes fresh databases, but MongoDB does not
upgrade an existing ordinary index merely because its schema now says `unique`.

## Inspect an existing deployment

The following is an operator procedure, **not** a startup migration. No live
records or indexes are dropped by this change. Before changing an existing
deployment, verify that a restorable backup exists, confirm MongoDB 6.0 or later
and that the operator has permission to use `collMod`, and arrange a maintenance
window. Select the **social** database configured by `MONGO_SOCIAL_URI` using an
owner-approved authenticated `mongosh` session (do not paste connection strings
or index violation details into pull requests or chat). Confirm `db.getName()`
and the collection name before running commands.

```javascript
// Read-only inspection. If the collection is absent, let the corrected model
// create its indexes normally. If it exists, inspect the actual index options.
db.livesessions.getIndexes()
```

- If `userId_1` exists with key `{ userId: 1 }` and `unique: true`, no migration
  is required. Other custom index definitions require individual review.
- If it does not exist, allow the corrected model to create it and verify the
  resulting index. If creation reports duplicate keys, stop for manual review.
- If the legacy ordinary `userId_1` index exists with exactly that key, use the
  in-place conversion below. Do not use `syncIndexes()`, `dropIndexes()`, or an
  automatic duplicate deletion script.

## Convert the legacy ordinary index

Run each command separately and check its result before continuing. Stop on
any error. The first step prevents new duplicate index entries without deleting
existing documents. The second scans for existing violations without finalizing
conversion. If the dry run reports duplicates, keep the existing documents and
review the affected sessions with the owner; do not proceed to the final step
until the conflicts have been resolved. A failed dry run leaves the index in
its prepared state, not fully unique.

```javascript
db.runCommand({ collMod: "livesessions", index: { name: "userId_1", prepareUnique: true } })
db.runCommand({ collMod: "livesessions", index: { name: "userId_1", unique: true }, dryRun: true })
db.runCommand({ collMod: "livesessions", index: { name: "userId_1", unique: true } })
db.livesessions.getIndexes()
```

Check that the final index has `unique: true`, the group index remains, and
restarting the corrected backend reports no LiveSession index conflict. If the
server version, topology, permissions or index options differ, seek a reviewed
migration rather than improvising a destructive replacement. See the official
[MongoDB index conversion guide](https://www.mongodb.com/docs/manual/core/index-unique/convert-to-unique/).

## Regression coverage

The required security workflow runs `server/tests/liveSessionIndex.test.js`
against disposable MongoDB 7. It checks model initialization, simultaneous
inserts across groups, separate-user inserts, in-place conversion without losing
records, and refusal to silently resolve existing duplicates. Test databases
have random names and the test refuses non-loopback/unapproved configurations.
Neither the test nor the fix connects to a deployed database.
