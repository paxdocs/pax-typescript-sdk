/**
 * WebSocket example — subscribe to fast_tick + trade + account.
 *
 *     export PAX_TEST_KEY="sk_test_..."
 *     npx tsx examples/03_websocket.ts
 */

import { PaxWSClient } from "../src/index.js";

const key = process.env.PAX_TEST_KEY;
if (!key) throw new Error("Set PAX_TEST_KEY env var");

const ws = new PaxWSClient({
  apiKey: key,
  env: "sandbox",
  subscribeOnConnect: ["fast_tick", "trade_executed", "account", "fast_round_settled"],
});

ws.on("fast_tick", (e) => console.log("tick", (e as any).items));
ws.on("trade_executed", (e) =>
  console.log("trade", (e as any).trade_id, (e as any).side, (e as any).size, "@", (e as any).price));
ws.on("account", (e) => console.log("balance", (e as any).balance_free));
ws.on("fast_round_settled", (e) => console.log("settled", (e as any).market_id, "→", (e as any).winning_outcome_id));
ws.onError((err) => console.error("ws error:", err.message));

process.on("SIGINT", () => { ws.close(); process.exit(0); });

// Resolves as soon as the socket is OPEN and initial subscriptions are sent.
await ws.connect();
console.log("Connected. Streaming events — Ctrl-C to exit.");

// Dynamic subscribe later — remembered on reconnect.
setTimeout(() => ws.subscribe(["market_updated"]), 5_000);

// Keep the process alive.
await new Promise(() => { /* never resolves */ });
