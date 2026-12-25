/** Store full Fjell snapshots as BSON. Keep the original field order for guarded writes. */
import {
  Int32,
  Long,
  MongoServerError,
  ObjectId,
  type Collection,
  type Document,
  type Filter,
} from "mongodb";
import {
  Conflict,
  Duplicate,
  InvalidStorage,
  StoreCodec,
  type Key,
  type Packet,
  type Snapshot,
  type Store,
} from "@fjell/store-codec";
export {
  Conflict,
  Duplicate,
  InvalidStorage,
  StoreCodec,
} from "@fjell/store-codec";
export type { Key, Snapshot, Store } from "@fjell/store-codec";

export interface MongoRecord {
  _id: string;
  space: string;
  kind: string;
  token: string;
  owner: string;
  generation: ObjectId;
  item: Document;
}

const simple = { locale: "simple" };
const read = {
  collation: simple,
  readPreference: "primary",
  promoteValues: false,
  promoteLongs: false,
  useBigInt64: false,
} as const;
const write = { writeConcern: { w: "majority" } } as const;

function metadata(p: Packet) {
  return {
    _id: p.address,
    space: p.space,
    kind: p.kind,
    token: p.token,
    owner: p.owner,
  };
}
// JS numbers outside int32 would otherwise be sent as doubles. The profile
// guarantees that each one is an exactly representable signed integer.
function bson(value: unknown): unknown {
  if (typeof value === "number" && (value > 2147483647 || value < -2147483648))
    return Long.fromNumber(value);
  if (Array.isArray(value)) return value.map(bson);
  if (value && typeof value === "object") return fields(value);
  return value;
}
function fields(value: object): Document {
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, bson(v)]),
  );
}
function plain(value: unknown, depth = 0): unknown {
  if (depth > 64) throw new InvalidStorage();
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (value instanceof Int32) return value.valueOf();
  if (value instanceof Long && value._bsontype === "Long") {
    const n = value.toNumber();
    if (Number.isSafeInteger(n)) return n;
  }
  if (Array.isArray(value)) return value.map((v) => plain(v, depth + 1));
  if (
    value &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, plain(v, depth + 1)]),
    );
  }
  throw new InvalidStorage();
}
function record(p: Packet): MongoRecord {
  return { ...metadata(p), generation: new ObjectId(), item: fields(p.item) };
}

export class MongoStore implements Store {
  readonly #db: Collection<MongoRecord>;
  readonly #codec: StoreCodec;
  constructor(collection: Collection<MongoRecord>, codec: StoreCodec) {
    this.#db = collection;
    this.#codec = codec;
  }
  /** Explicit opt-in for an application-approved collection. */
  async initialize(): Promise<void> {
    await this.#db.createIndex(
      { space: 1, kind: 1, owner: 1, token: 1 },
      { name: "fjell_children_s1", collation: simple, ...write },
    );
  }
  #decode(doc: MongoRecord): Packet {
    if (Object.keys(doc).length !== 7 || !(doc.generation instanceof ObjectId))
      throw new InvalidStorage();
    let p: Packet;
    try {
      p = this.#codec.pack(plain(doc.item));
    } catch {
      throw new InvalidStorage();
    }
    if (
      doc._id !== p.address ||
      doc.space !== p.space ||
      doc.kind !== p.kind ||
      doc.token !== p.token ||
      doc.owner !== p.owner
    )
      throw new InvalidStorage();
    return p;
  }
  async get(key: Key): Promise<Snapshot | null> {
    const address = this.#codec.address(key);
    const doc = await this.#db.findOne({ _id: address }, read);
    if (!doc) return null;
    if (doc._id !== address) throw new InvalidStorage();
    return this.#decode(doc).item;
  }
  async create(value: Snapshot): Promise<void> {
    const p = this.#codec.pack(value);
    try {
      await this.#db.insertOne(record(p), write);
    } catch (error) {
      if (
        error instanceof MongoServerError &&
        error.code === 11000 &&
        (await this.#db.findOne(
          { _id: p.address },
          { ...read, projection: { _id: 1 } },
        ))
      )
        throw new Duplicate();
      throw error;
    }
  }
  async #match(expected: Packet): Promise<Filter<MongoRecord>> {
    const doc = await this.#db.findOne({ _id: expected.address }, read);
    if (!doc || this.#decode(doc).body !== expected.body) throw new Conflict();
    return {
      ...metadata(expected),
      generation: doc.generation,
      item: { $eq: doc.item },
    };
  }
  async replace(expected: Snapshot, next: Snapshot): Promise<void> {
    const p = this.#codec.pack(expected),
      q = this.#codec.pack(next);
    if (p.address !== q.address) throw new InvalidStorage();
    const result = await this.#db.replaceOne(await this.#match(p), record(q), {
      collation: simple,
      ...write,
    });
    if (result.matchedCount !== 1) throw new Conflict();
  }
  async remove(expected: Snapshot): Promise<void> {
    const result = await this.#db.deleteOne(
      await this.#match(this.#codec.pack(expected)),
      { collation: simple, ...write },
    );
    if (result.deletedCount !== 1) throw new Conflict();
  }
  /** One page of direct children in binary token order. */
  async children(
    kind: string,
    parent: Key | null,
    limit = 50,
    offset = 0,
  ): Promise<Snapshot[]> {
    const owner = this.#codec.group(kind, parent, limit, offset);
    const query = { space: this.#codec.space, kind, owner };
    const docs = await this.#db
      .find(query, read)
      .sort({ token: 1 })
      .skip(offset)
      .limit(limit)
      .toArray();
    return docs.map((doc) => {
      const p = this.#decode(doc);
      if (p.owner !== owner || p.kind !== kind) throw new InvalidStorage();
      return p.item;
    });
  }
}
