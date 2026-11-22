import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { buildCanonical, signRequest } from "../src/auth.js";

const KEY = "sk_live_" + "a".repeat(40);
const gateway = (ts: string, nonce: string, method: string, path: string, body: string): string =>
  createHmac("sha256", KEY).update([ts, nonce, method, path, body].join("\n")).digest("base64");

describe("signRequest — matches the gateway byte for byte", () => {
  it("canonical layout", () => {
    expect(buildCanonical(1700000000, "n1", "post", "/v1/orders?x=1", '{"a":1}'))
      .toBe('1700000000\nn1\nPOST\n/v1/orders?x=1\n{"a":1}');
  });

  it("headers + signature", async () => {
    const h = await signRequest({
      method: "POST", pathWithQuery: "/v1/orders", body: '{"a":1}',
      keyId: "api_0123456789ab", apiKey: KEY, timestampSec: 1700000000, nonce: "abc",
    });
    expect(Object.keys(h).sort()).toEqual(["PAX-ADDRESS", "PAX-NONCE", "PAX-SIGNATURE", "PAX-TIMESTAMP"]);
    expect(h["PAX-TIMESTAMP"]).toBe("1700000000");
    expect(h["PAX-SIGNATURE"]).toBe(gateway("1700000000", "abc", "POST", "/v1/orders", '{"a":1}'));
  });

  it("fresh nonce per call", async () => {
    const a = await signRequest({ method: "GET", pathWithQuery: "/v1/balance", body: "", keyId: "api_x", apiKey: KEY });
    const b = await signRequest({ method: "GET", pathWithQuery: "/v1/balance", body: "", keyId: "api_x", apiKey: KEY });
    expect(a["PAX-NONCE"]).not.toBe(b["PAX-NONCE"]);
  });

  it("needs keyId and apiKey", async () => {
    await expect(signRequest({ method: "GET", pathWithQuery: "/", body: "", keyId: "", apiKey: KEY })).rejects.toThrow();
  });
});
