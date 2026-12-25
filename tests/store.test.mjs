import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { MongoClient, MongoServerError, ObjectId, Double } from "mongodb";
import {
  MongoStore,
  StoreCodec,
  InvalidStorage,
  Conflict,
  Duplicate,
} from "@fjell/lib-mongodb";

const read = (name) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)),
  );
const domain = read("ledger");
const rows = read("ledger-items");
const entry = rows[2];
const changed = { ...entry, category: "adjustment" };
const url = process.env.FJELL_MONGO_URL;
assert.ok(
  url && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname),
  "FJELL_MONGO_URL must name a local server",
);

async function setup(t) {
  const client = await new MongoClient(url, {
    serverSelectionTimeoutMS: 5000,
    directConnection: true,
  }).connect();
  const scope = "a" + randomUUID();
  const db = client.db("fjell_test").collection(scope);
  const c = new StoreCodec(domain, scope),
    d = new StoreCodec(domain, scope.toUpperCase());
  t.after(async () => {
    try {
      await db.drop();
    } finally {
      await client.close();
    }
  });
  return { db, c, d, store: new MongoStore(db, c) };
}

test("full snapshot operations, typed identities and isolated scopes", async (t) => {
  const { db, d, store } = await setup(t);
  const other = new MongoStore(db, d);
  assert.equal(await store.get(entry.key), null);
  for (const row of rows) {
    await store.create(row);
    assert.deepEqual(await store.get(row.key), row);
    assert.equal(await other.get(row.key), null);
  }
  await other.create(entry);
  await assert.rejects(store.create(changed), Duplicate);
  await assert.rejects(store.replace(entry, rows[3]), InvalidStorage);
  await assert.rejects(store.replace(entry, null));
  await assert.rejects(store.replace(entry, { ...changed, extra: 1 }));
  assert.deepEqual(await store.get(entry.key), entry);
  await store.replace(entry, changed);
  await assert.rejects(store.remove(entry), Conflict);
  await assert.rejects(store.replace(entry, changed), Conflict);
  assert.deepEqual(await store.get(entry.key), changed);
  assert.deepEqual(await other.get(entry.key), entry);
  await store.remove(changed);
  assert.equal(await store.get(entry.key), null);
  await assert.rejects(store.replace(changed, entry), Conflict);
  await assert.rejects(store.remove(entry), Conflict);
});

test("request and write values are captured before yielding to I/O", async (t) => {
  const { store } = await setup(t);
  const input = structuredClone(entry);
  const creating = store.create(input);
  input.amountMinor = 0;
  await creating;
  const reading = store.get(input.key);
  input.key.pk = 1;
  assert.deepEqual(await reading, entry);
});

test("racing clients produce one winner per distinct edit", async (t) => {
  const { store, c, db } = await setup(t);
  const peers = Array.from({ length: 6 }, () => db);
  async function race(action, expected, prefix) {
    const results = await Promise.all(
      peers.map(async (client, i) => {
        const row = { ...entry, category: prefix + i };
        try {
          await action(new MongoStore(client, c), row);
          return row;
        } catch (err) {
          assert.ok(err instanceof expected);
          return null;
        }
      }),
    );
    const winners = results.filter(Boolean);
    assert.equal(winners.length, 1);
    assert.deepEqual(await store.get(entry.key), winners[0]);
    return winners[0];
  }
  const initial = await race((s, row) => s.create(row), Duplicate, "op");
  await race((s, row) => s.replace(initial, row), Conflict, "revision");
});

test("native BSON, token order, strict pages, parents and scope", async (t) => {
  const { db, store, c, d } = await setup(t);
  await store.initialize();
  await store.initialize();
  assert.ok(
    (await db.indexes()).some((idx) => idx.name === "fjell_children_s1"),
  );
  for (const row of [...rows].reverse()) await store.create(row);
  await new MongoStore(db, d).create(entry);
  assert.deepEqual(await store.children("account", null), rows.slice(0, 1));
  assert.deepEqual(
    await store.children("entry", rows[1].key),
    rows.slice(2, 4),
  );
  assert.deepEqual(
    await store.children("entry", rows[1].key, 1, 1),
    rows.slice(3, 4),
  );
  assert.deepEqual(await store.children("entry", rows[1].key, 1, 2), []);
  assert.deepEqual(
    await store.children("entry", { ...rows[1].key, pk: "else" }),
    [],
  );
  await assert.rejects(store.children("entry", null), InvalidStorage);
  await assert.rejects(store.children("entry", rows[0].key), InvalidStorage);
  await assert.rejects(store.children("entry", rows[1].key, 0), InvalidStorage);
  await assert.rejects(
    store.children("entry", rows[1].key, 1, -1),
    InvalidStorage,
  );
  const raw = await db.findOne({ _id: c.address(entry.key) });
  assert.equal(raw.item.refs.merchant.key.pk, "m-9");
});

test("one damaged record cannot be exposed, replaced or deleted", async (t) => {
  const { db, store, c, d } = await setup(t);
  await store.create(entry);
  const q = { _id: c.address(entry.key) },
    raw = await db.findOne(q);
  for (const updates of [
    { space: d.space },
    { owner: "bad" },
    { token: "bad" },
    { kind: "wrong" },
    { extra: 1 },
    { generation: "wrong" },
    { item: { ...entry, amountMinor: new Double(1) } },
    { item: rows[3] },
  ]) {
    await db.replaceOne(q, { ...raw, ...updates });
    await assert.rejects(store.get(entry.key), InvalidStorage);
    await assert.rejects(store.remove(entry), InvalidStorage);
    await assert.rejects(store.replace(entry, changed), InvalidStorage);
    assert.equal((await db.findOne(q))._id, raw._id);
  }
  await assert.rejects(store.children("entry", rows[1].key), InvalidStorage);
});
test("int64 values round trip, unrelated unique constraints propagate", async (t) => {
  const { db, store } = await setup(t);
  await db.createIndex({ "item.currency": 1 }, { unique: true });
  const huge = { ...entry, amountMinor: Number.MAX_SAFE_INTEGER };
  await store.create(huge);
  assert.deepEqual(await store.get(entry.key), huge);
  assert.equal(
    await db.countDocuments({ "item.amountMinor": { $type: "long" } }),
    1,
  );
  await assert.rejects(store.create(rows[3]), MongoServerError);
  await store.replace(huge, entry);
  assert.deepEqual(await store.get(entry.key), entry);
});
for (const method of ["replaceOne", "deleteOne"])
  test(
    "a generation change before " + method + " blocks the write",
    async (t) => {
      const { db, store, c } = await setup(t);
      await store.create(entry);
      const original = db[method].bind(db);
      t.mock.method(db, method, async (...args) => {
        await db.updateOne(
          { _id: c.address(entry.key) },
          { $set: { generation: new ObjectId() } },
        );
        return original(...args);
      });
      await assert.rejects(
        method === "replaceOne"
          ? store.replace(entry, changed)
          : store.remove(entry),
        Conflict,
      );
      assert.deepEqual(await store.get(entry.key), entry);
    },
  );
