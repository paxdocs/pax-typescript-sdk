/**
 * Error handling — catch specific error classes and inspect request_id.
 *
 *     export PAX_TEST_KEY="sk_test_..."
 *     npx tsx examples/05_errors.ts
 */

import {
  PaxClient,
  PaxError,
  PaxRateLimitError,
  PaxSandboxOnlyError,
  PaxValidationError,
  PaxWrongEnvKeyError,
} from "../src/index.js";

const key = process.env.PAX_TEST_KEY;
if (!key) throw new Error("Set PAX_TEST_KEY env var");

const pax = new PaxClient({ apiKey: key, env: "sandbox" });

// Deliberately invalid template params to trigger 400.
try {
  await pax.markets.create({
    templateId: "crypto_price_binary_60s",
    params: { asset: "DOGE" }, // enum reject
  });
} catch (e) {
  if (e instanceof PaxValidationError) {
    console.error("Validation:", e.code, e.details.field, "allowed=", e.details.allowed);
    console.error("Request id:", e.requestId);
  } else if (e instanceof PaxWrongEnvKeyError) {
    console.error("Wrong env — did you use sk_test_ on production?");
  } else if (e instanceof PaxSandboxOnlyError) {
    console.error("Sandbox-only endpoint hit on prod");
  } else if (e instanceof PaxRateLimitError) {
    console.error(`Rate limited — retry after ${e.retryAfter}s`);
  } else if (e instanceof PaxError) {
    // Blanket catch for anything server-side we didn't specifically type.
    console.error(`[${e.code}] ${e.message} (req=${e.requestId}, status=${e.httpStatus})`);
  } else {
    throw e; // non-PAX error — propagate
  }
}

// Inspect the raw Response to get rate-limit metadata.
const { data: account, response, requestId } = await pax.account.retrieve().withResponse();
console.log("Account:", account.id, "req=", requestId);
console.log("Remaining rate limit:", response.headers.get("x-ratelimit-remaining"));
