import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { MongoDecisionStore } from "@fjell/lib-mongodb/decisions";
export async function fixture(t, _dialect, run) {
  const port = Number(process.env.FJELL_MONGO_PORT);
  assert(
    Number.isInteger(port) && port > 1024 && port <= 65535,
    "Use a disposable local MongoDB port",
  );
  const name = "fjell_lab_" + (run?.namespace ?? randomUUID()).replaceAll("-", "");
  let client;
  const open = async () => {
    await client?.close();
    client = await MongoClient.connect("mongodb://127.0.0.1:" + port + "/?directConnection=true", {
      serverSelectionTimeoutMS: 4000,
      connectTimeoutMS: 4000,
    });
    return new MongoDecisionStore(client.db(name));
  };
  t.after(async () => {
    await client?.close();
  });
  return { store: await open(), reopen: open };
}
