# @predictasiax/api — TypeScript SDK

Official TypeScript / JavaScript SDK for the PredictAsiaX Trader Track API.

**Status**: coming (v1.0.0 in development). Meanwhile:

- Python SDK: [pax-api](https://github.com/predictasiax/pax-python-sdk)
- OpenAPI codegen: `openapi-generator generate -i https://docs.predictasiax.com/downloads/openapi.json -g typescript-axios -o pax-ts-client`
- Docs: https://docs.predictasiax.com
- Developer: https://predictasiax.com/developer

## Planned features (v1.0)

- Full TypeScript type coverage
- HMAC signing helper (Polymarket-compatible 5-header pattern)
- Retry + backoff on 429/5xx
- WebSocket wrapper with auto-reconnect
- Node + browser support
- ESM + CJS builds
- Vitest test suite
- Publish to npm as `@predictasiax/api`

## Get notified

Watch this repo (top-right ⭐) or follow [@PredictAsiaX_](https://twitter.com/PredictAsiaX_).

## License

MIT
