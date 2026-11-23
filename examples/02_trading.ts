/**
 * HMAC-signed trading: the key signs requests and is never sent.
 *
 *     export PAX_API_KEY="sk_live_..."   # shown once at mint time
 *     export PAX_KEY_ID="api_..."        # the key's id
 *     npx tsx examples/02_trading.ts
 */

import { PaxClient, PaxError } from "../src/index.js";

const apiKey = process.env.PAX_API_KEY;
const keyId = process.env.PAX_KEY_ID;
if (!apiKey || !keyId) throw new Error("Set PAX_API_KEY and PAX_KEY_ID");

const pax = new PaxClient({ apiKey, keyId });
console.log("balance:", await pax.account.balance());

try {
  // Limit BUY of the YES outcome. client_order_id is generated once, so a
  // retried request can never place a second order.
  const order = await pax.orders.place({ marketId: "hadjar-f1-2026", side: "yes", price: "0.02", size: "50" });
  console.log("order:", order);
  console.log("open:", await pax.orders.list({ limit: 10 }));
  await pax.orders.cancelAll({ marketId: "hadjar-f1-2026" });
} catch (e) {
  if (e instanceof PaxError) console.error(`[${e.code}] ${e.message}`);
  else throw e;
}
