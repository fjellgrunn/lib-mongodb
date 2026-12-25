/** Store full Fjell snapshots as BSON. Keep the original field order for guarded writes. */
import { ObjectId, type Collection, type Document } from "mongodb";
import { StoreCodec, type Key, type Snapshot, type Store } from "@fjell/store-codec";
export { Conflict, Duplicate, InvalidStorage, StoreCodec, } from "@fjell/store-codec";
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
export declare class MongoStore implements Store {
    #private;
    constructor(collection: Collection<MongoRecord>, codec: StoreCodec);
    /** Explicit opt-in for an application-approved collection. */
    initialize(): Promise<void>;
    get(key: Key): Promise<Snapshot | null>;
    create(value: Snapshot): Promise<void>;
    replace(expected: Snapshot, next: Snapshot): Promise<void>;
    remove(expected: Snapshot): Promise<void>;
    /** One page of direct children in binary token order. */
    children(kind: string, parent: Key | null, limit?: number, offset?: number): Promise<Snapshot[]>;
}
