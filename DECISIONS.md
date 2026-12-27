# Store decisions in MongoDB

`@fjell/lib-mongodb/decisions` implements the storage contract from `@fjell/decisions/store`. Use primary reads, majority writes and generation checks for decision scopes in MongoDB. The ordinary Item API is unchanged.

Install Decisions 0.2.0 and this component together with Node.js 22.14+ or 24.

~~~sh
npm install --save-exact https://github.com/fjellgrunn/studio/releases/download/v0.2.0/fjell-decisions-0.2.0.tgz https://github.com/fjellgrunn/lib-mongodb/releases/download/v0.2.0/fjell-lib-mongodb-0.2.0.tgz
~~~

Supply `db`, a MongoDB driver Db, for example the result of client.db("inventory"). The host must supply an authenticated `access` object with a scope, actor and authorization function. The calling application supplies the initial offers, goals and coverage in `seed`.

```js
import { StoredDecisions } from "@fjell/decisions/store";
import { MongoDecisionStore } from "@fjell/lib-mongodb/decisions";

const store = new MongoDecisionStore(db);
const host = new StoredDecisions(store, access);
await host.initialize(seed); // Only for a new scope
const decision = await host.current(0);
console.log(decision.ref.key, decision.answer);
```

To resume, construct the host again with the same scope and omit initialization. Pass `host.reader()` to observers. Keep the raw store and the host in trusted code.

## Persistence

The collection defaults to `fjell_decision_scopes_v1`. Each scope has one document with an exact string identity, a fresh generation and a JSON image. A conditional replacement checks both the scope and the generation. Reads use the primary and majority read concern. Writes request majority acknowledgement. The per-image limit is 12 MiB.

Use an ordinary collection with simple collation, a unique `_id`, and no TTL. A separate collection can be passed as the second constructor argument. Keep independent writers away from the documents. The comparison covers all data in the scope. Other collections need their own transactions.

All changes to the protected facts, holds, permissions and bookings must go through the same authority. If records in another system change independently, its writes are outside this guarantee. Retry an uncertain approval with its original decision reference and request ID. External provisioning needs a separate protocol.

## Verify from source

Run `npm run build`, then `npm run test:decisions`. Use the isolated integration launcher in the source kit. It supplies FJELL_MONGO_PORT for this test. The test races three writers, checks the stored result after reopening and rejects stale or oversized replacements.
