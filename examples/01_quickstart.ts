/**
 * Quickstart — public reads, then authenticated reads.
 *
 *     export PAX_API_KEY="sk_live_..."   # optional
 *     npx tsx examples/01_quickstart.ts
 */

import { PaxClient } from "../src/index.js";

const pub = new PaxClient();
console.log("health:", await pub.health());
console.log("audit:", (await pub.audit.status()).events);
console.log("book:", await pub.markets.orderbook("hadjar-f1-2026"));

const key = process.env.PAX_API_KEY;
if (key) {
  const pax = new PaxClient({ apiKey: key });
  console.log("balance:", await pax.account.balance());
  console.log("positions:", await pax.account.positions());
}
