/**
 * Auto-pagination — three equivalent ways to walk large lists.
 *
 *     export PAX_TEST_KEY="sk_test_..."
 *     npx tsx examples/04_pagination.ts
 */

import { PaxClient } from "../src/index.js";

const key = process.env.PAX_TEST_KEY;
if (!key) throw new Error("Set PAX_TEST_KEY env var");

const pax = new PaxClient({ apiKey: key, env: "sandbox" });

// (1) Async iterator — walks every page as you consume.
let count = 0;
for await (const market of pax.markets.list({ category: "crypto", limit: 20 })) {
  count++;
  if (count <= 5) console.log(count, market.id, market.title);
  if (count >= 50) break; // early exit — no wasted requests
}
console.log(`Walked ${count} markets\n`);

// (2) Manual page-by-page control.
let page = await pax.markets.list({ category: "crypto", limit: 20 });
while (true) {
  console.log(`Page has ${page.data.length}, next=${page.nextCursor ?? "-"}`);
  if (!page.hasNextPage()) break;
  page = await page.getNextPage();
}

// (3) Collect (bounded) — for small lists or CLI dumps.
const all = await pax.markets.list({ limit: 100 }).then((p) => p.collect({ limit: 500 }));
console.log(`\nCollected ${all.length} markets`);
