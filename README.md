# @fjell/lib-mongodb · TypeScript

**Release 0.2.0** · [Store Decisions in MongoDB](DECISIONS.md) with `@fjell/lib-mongodb/decisions`.

Stores one Item per MongoDB document. Index the parent key and kind to read pages of direct children, and check the current value before a write.

[Source release 0.2.0](https://github.com/fjellgrunn/lib-mongodb/releases/tag/v0.2.0) · [Tests](tests) · [Integration checks](docs/playbooks.md)

## Read direct children

Select entries by kind and the entire parent token. Sort by complete identity before applying a page limit. With entry `0` under each of two accounts, a page for account `A` must exclude the entry under `B`.

**Public API** · `MongoStore`

## Install in an application

Use Node.js 22.14+ or 24 with npm. Install this source archive in your application and commit the lockfile.

```sh
npm install --save-exact https://github.com/fjellgrunn/lib-mongodb/releases/download/v0.2.0/fjell-lib-mongodb-0.2.0.tgz
```

[API reference](https://getfjell.com/lib-mongodb.html?language=typescript) · [Diagram](https://getfjell.com/diagrams.html?language=typescript#flow-lib-mongodb) · [Dependencies](https://getfjell.com/architecture.html?language=typescript#part-lib-mongodb)

## Run the example

This is a v0.2.0 source project. Start in a clean checkout with Node.js 22.14+ or 24.
Use an isolated local MongoDB server with permission to create and drop test collections in `fjell_test`. CI uses MongoDB 8. The example runs on a disposable collection named with a random suffix. It removes that collection when finished.

```sh
export FJELL_MONGO_URL=mongodb://127.0.0.1:27017
npm ci && npm run example
```

The direct-child page returns four field values in key order, 7, 1, 9 and 4. It includes historical records under the selected parent.

<details>
<summary>Sample application · fixture values and source</summary>

The first team’s 2026 season returns shirts 7, 1, 9 and 4 in token order. This page includes historical registrations, including ones that have ended.

```js
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { MongoStore, StoreCodec } from "@fjell/lib-mongodb";

const url = process.env.FJELL_MONGO_URL;
if (
  !url ||
  !/^mongodb:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}\/?$/.test(url)
)
  throw Error("Use an isolated local MongoDB server");
const read = (name) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)),
  );
const codec = new StoreCodec(read("cup"), "demo");
const rows = codec.snapshot(read("cup-items"));
const season = rows.find((row) => row.key.kt === "season");
const client = await new MongoClient(url, {
  serverSelectionTimeoutMS: 5000,
  directConnection: true,
}).connect();
const db = client.db("fjell_test").collection("demo_" + randomUUID());
try {
  const store = new MongoStore(db, codec);
  await store.initialize();
  for (const row of rows) await store.create(row);
  const roster = await store.children("registration", season.key);
  console.log(
    JSON.stringify({
      season: season.key.pk,
      shirts: roster.map((row) => row.shirt),
    }),
  );
} finally {
  try {
    await db.drop();
  } finally {
    await client.close();
  }
}
```

</details>

## When to use it

Use this collection for primary and contained Items, direct-child pages, insert-only creates and conditional whole-document replacements and removals. The application supplies permissions and lifecycle policy. Calling initialize creates the direct-child index explicitly.

If writes must update multiple records atomically, design the application transaction with the driver. If a point lookup with expiry is sufficient, consider Redis. For aggregates over a frozen export, use a reporting store.

## Document layout

| Field | Purpose |
| --- | --- |
| `_id` | [Store Codec](https://github.com/fjellgrunn/store-codec) address for one scope and typed key |
| `space` | Domain, version and authorized scope |
| `kind` · `owner` · `token` | Indexed coordinate, immediate-parent token and complete typed identity |
| `generation` | Fresh BSON ObjectId for each successful write |
| `item` | Full native document with `key`, `events`, declared scalar fields and independent reference keys |

Use an application-owned collection with simple binary collation, default driver BSON codecs, and ordinary acknowledged writes. The adapter requests primary reads, majority writes and simple read and mutation comparisons. Initialize the compound index once with a migration identity, then remove index management from ordinary runtime work. A child query constrains `space`, `kind` and `owner` and sorts by `token`. Offset pages may shift across concurrent changes. A primary listing uses a null or absent parent. Valid limits are 1–1000 at offsets 0–1,000,000.

`create` inserts. An occupied address raises a duplicate. A different unique constraint error is propagated. `replace` and `remove` compare the full logical snapshot, then match the generation and original BSON in a single conditional mutation. This second check closes the race between the read and the mutation. A body that changed and returned to the expected values **before** that read compares equal. Carry a domain revision when every intervening edit matters.

Use a new collection for this layout. If a collection already has documents, stage a verified import in a separate collection. Use one database connection pool per application lifecycle outside the standalone demo. Keep identifiers and body data out of error reports. Authorize all reads and mutations, including references to other Items. No parent creation, cascade or multi-document transaction is implicit.

## Verify a change

```sh
export FJELL_MONGO_URL=mongodb://127.0.0.1:27017
npm ci && npm test && npm run example && npm pack --dry-run
```

Use the pinned revisions in this repository. See the [playbooks](docs/playbooks.md)
for failure cases and the [Apache 2.0 license](LICENSE) for terms.
