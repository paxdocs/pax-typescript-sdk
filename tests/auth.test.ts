import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { buildMessage, signRequest } from "../src/auth.js";

describe("auth — HMAC signing", () => {
  it("buildMessage constructs canonical form", () => {
    expect(buildMessage("GET", "/v1/markets", "", 1786190400000)).toBe("1786190400000GET/v1/markets");
    expect(buildMessage("post", "/v1/orders", '{"a":1}', 1)).toBe('1POST/v1/orders{"a":1}');
    expect(buildMessage("GET", "/v1/markets?category=crypto", "", 42)).toBe("42GET/v1/markets?category=crypto");
  });

  it("signRequest matches reference HMAC-SHA256", async () => {
    const secret = "0123456789abcdef".repeat(4);
    const ts = 1786190400000;
    const expected = createHmac("sha256", secret).update(`${ts}GET/v1/health`).digest("base64");
    const h = await signRequest({
      method: "GET", path: "/v1/health", body: "",
      keyId: "sk_live_ABC", secret, passphrase: "pass", timestampMs: ts,
    });
    expect(h.POLY_ACCESS_KEY).toBe("sk_live_ABC");
    expect(h.POLY_TIMESTAMP).toBe(String(ts));
    expect(h.POLY_PASSPHRASE).toBe("pass");
    expect(h.POLY_SIGNATURE).toBe(expected);
  });

  it("signature differs when body changes", async () => {
    const secret = "s".repeat(32);
    const h1 = await signRequest({ method: "POST", path: "/v1/orders", body: '{"size":"1"}', keyId: "k", secret, passphrase: "p", timestampMs: 1 });
    const h2 = await signRequest({ method: "POST", path: "/v1/orders", body: '{"size":"2"}', keyId: "k", secret, passphrase: "p", timestampMs: 1 });
    expect(h1.POLY_SIGNATURE).not.toBe(h2.POLY_SIGNATURE);
  });

  it("signature differs when timestamp changes", async () => {
    const secret = "s".repeat(32);
    const h1 = await signRequest({ method: "GET", path: "/v1/health", body: "", keyId: "k", secret, passphrase: "p", timestampMs: 1 });
    const h2 = await signRequest({ method: "GET", path: "/v1/health", body: "", keyId: "k", secret, passphrase: "p", timestampMs: 2 });
    expect(h1.POLY_SIGNATURE).not.toBe(h2.POLY_SIGNATURE);
  });

  it("method is upcased", async () => {
    const secret = "s".repeat(32);
    const h1 = await signRequest({ method: "get", path: "/v1/health", body: "", keyId: "k", secret, passphrase: "p", timestampMs: 1 });
    const h2 = await signRequest({ method: "GET", path: "/v1/health", body: "", keyId: "k", secret, passphrase: "p", timestampMs: 1 });
    expect(h1.POLY_SIGNATURE).toBe(h2.POLY_SIGNATURE);
  });
});
