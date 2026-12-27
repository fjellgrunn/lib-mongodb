import { type Db } from "mongodb";
/** A single document covers the complete authority, including absent holds. */
export declare class MongoDecisionStore {
    #private;
    readonly backend = "mongodb";
    readonly maxBytes: number;
    constructor(db: Db, collection?: string);
    load(scope: string): Promise<{
        token: string;
        body: string;
    } | null>;
    commit(scope: string, token: string | null, body: string): Promise<boolean>;
}
