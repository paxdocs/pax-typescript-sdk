/**
 * Trading lifecycle — place a market order, wait for fill, cancel a stale limit order.
 *
 *     export PAX_TEST_KEY="sk_test_..."
 *     npx tsx examples/02_trading.ts
 *
 * IMPORTANT: sandbox only. Uses idempotency-key so you can safely re-run.
 */

import { PaxClient, PaxError } from "../src/index.js";

const key = process.env.PAX_TEST_KEY;
if (!key) throw new Error("Set PAX_TEST_KEY env var");

const pax = new PaxClient({ apiKey: key, env: "sandbox" });

// Top up first — sandbox faucet is unlimited but throttled.
await pax.sandbox.faucet();

// Grab the first open crypto market.
const page = await pax.markets.list({ category: "crypto", status: "open", limit: 1 });
const market = page.data[0];
if (!market) throw new Error("No open markets on sandbox");
const yesOutcome = market.outcomes.find((o) => o.name.toLowerCase() === "yes") ?? market.outcomes[0];

console.log("Trading on", market.id, "outcome", yesOutcome.id);

// Market buy — will fill immediately on sandbox liquidity.
try {
  const order = await pax.orders.place(
    {
      marketId: market.id,
      outcomeId: yesOutcome.id,
      side: "buy",
      orderType: "market",
      size: "10",
    },
    { idempotencyKey: `demo-${market.id}-${Date.now()}` },
  );
  console.log("Filled:", order.id, "avg", order.avg_fill_price);
} catch (e) {
  if (e instanceof PaxError) {
    console.error("Order rejected:", e.code, e.message, "req=", e.requestId);
    process.exit(1);
  }
  throw e;
}

// Show updated position.
const positions = await pax.account.positions();
console.log(`${positions.length} open position(s)`);

// Place a limit order far from the mid-price so it stays open.
const stale = await pax.orders.place({
  marketId: market.id,
  outcomeId: yesOutcome.id,
  side: "buy",
  orderType: "limit",
  size: "1",
  price: "0.01",
});
console.log("Placed limit order", stale.id, "status", stale.status);

// Cancel it right away.
const cancelled = await pax.orders.cancel(stale.id);
console.log("Cancelled — status", cancelled.status);
