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
