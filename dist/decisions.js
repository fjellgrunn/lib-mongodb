import { randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
const collation = { locale: "simple" };
const writeConcern = { w: "majority" };
/** A single document covers the complete authority, including absent holds. */
export class MongoDecisionStore {
    backend = "mongodb";
    maxBytes = 12 * 1024 * 1024;
    #rows;
    constructor(db, collection = "fjell_decision_scopes_v1") {
        this.#rows = db.collection(collection);
    }
    async load(scope) {
        const row = await this.#rows.findOne({ _id: scope }, {
            readPreference: "primary",
            readConcern: { level: "majority" },
            collation,
        });
        if (row === null)
            return null;
        if (row._id !== scope ||
            typeof row.generation !== "string" ||
            !row.generation ||
            typeof row.body !== "string")
            throw new Error("Invalid decision document");
        return { token: row.generation, body: row.body };
    }
    async commit(scope, token, body) {
        if (!body || Buffer.byteLength(body) > this.maxBytes)
            throw new RangeError("Invalid image size");
        const next = { _id: scope, generation: randomUUID(), body };
        if (token === null) {
            try {
                await this.#rows.insertOne(next, { writeConcern });
                return true;
            }
            catch (error) {
                if (error instanceof MongoServerError &&
                    error.code === 11000 &&
                    error.keyPattern?._id === 1)
                    return false;
                throw error;
            }
        }
        if (typeof token !== "string" || !token)
            throw new TypeError("Invalid generation");
        const result = await this.#rows.replaceOne({ _id: scope, generation: token }, next, {
            writeConcern,
            collation,
            upsert: false,
        });
        return result.matchedCount === 1;
    }
}
