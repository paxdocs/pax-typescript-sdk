/**
 * Quickstart — sandbox lifecycle in ~15 lines.
 *
 *     export PAX_TEST_KEY="sk_test_..."
 *     npx tsx examples/01_quickstart.ts
 */

import { PaxClient } from "../src/index.js";

const key = process.env.PAX_TEST_KEY;
if (!key) throw new Error("Set PAX_TEST_KEY env var");

const pax = new PaxClient({ apiKey: key, env: "sandbox" });

// Top up sandbox balance.
const faucet = await pax.sandbox.faucet();
console.log("Balance:", faucet.balance_free, faucet.asset);

// Discover a template.
const templates = await pax.templates.list({ category: "crypto", marketType: "fast" });
const template = templates[0];
console.log("Template:", template?.id, template?.name);

// List a few markets.
const markets = await pax.markets.list({ category: "crypto", limit: 5 });
console.log(`Markets: ${markets.data.length} on first page, hasMore=${markets.hasMore}`);

// Reset sandbox state.
const reset = await pax.sandbox.reset();
console.log("Reset — balance now:", reset.balance_free);
