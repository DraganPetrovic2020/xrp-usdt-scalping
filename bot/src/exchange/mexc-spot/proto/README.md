# MEXC spot WebSocket protobuf definitions

## Source (pinned)

| | |
|---|---|
| Repository | https://github.com/mexcdevelop/websocket-proto |
| Commit | `0c9c4f35dd0fadc3a46a350e909a93379d81e811` |
| Commit date | 2026-09-09 (`Update PublicIncreaseDepthsV3Api.proto (#6)`) |
| Vendored on | 2026-10-08 |
| License | Apache-2.0 — see [`upstream/LICENSE`](upstream/LICENSE) |

`upstream/` contains **all** `.proto` files from that commit, byte-for-byte unmodified
(`.gitattributes` disables line-ending conversion). They are the reference copy and are
used by the tests to encode fixture frames from the full schema.

SHA-256 of the files we generate from:

```
d4a0fd5bb1cc64af0e1c4f39bfae34fb899b60d80309732196b60e9c9b35dbdf  upstream/PushDataV3ApiWrapper.proto
970d7a8971cb030914f694cefd0c90952fead1249b8afc2f545adef6bb6fbe17  upstream/PublicAggreDepthsV3Api.proto
8b4635a11ce5df016e6f1d3f5e3c73c648c38405308e75fc6911b19d8ffd7e6f  upstream/PublicAggreDealsV3Api.proto
```

## What we generate

Only the types the bot consumes, via [`PushDataV3ApiWrapper.subset.proto`](PushDataV3ApiWrapper.subset.proto):
the upstream wrapper with the same message name and field numbers, but with only two
`body` oneof variants kept:

| Field | Message | Channel |
|---|---|---|
| 313 | `PublicAggreDepthsV3Api` | `spot@public.aggre.depth.v3.api.pb@(100ms\|10ms)@<SYMBOL>` |
| 314 | `PublicAggreDealsV3Api` | `spot@public.aggre.deals.v3.api.pb@(100ms\|10ms)@<SYMBOL>` |

Frames carrying any other body still decode: protobufjs skips unknown fields
(`Reader.discardUnknown` defaults to `true` in protobufjs 8), and [`decode.ts`](decode.ts)
reports them as `body.kind === 'unsupported'`. Covered by `test/mexc-decode.test.ts`.

Output: `generated/mexc-push.js` + `generated/mexc-push.d.ts` (protobufjs static module,
ESM, committed — no build step at runtime). Do not edit by hand.

## Use `decode.ts`, not the generated code

The generated `.d.ts` declares int64 fields as `number`, but at runtime protobufjs returns
`Long` objects because its `long` dependency is installed (`--force-number` affects only the
emitted types). `decode.ts` is the parse boundary: it converts int64 to safe-integer numbers,
versions to `bigint`, and price/quantity strings to `Dec`, and is the only module that
imports from `generated/`.

## Regenerate

```sh
pnpm --filter @xrp/bot proto:gen
```

To update upstream: re-vendor all files from a new commit into `upstream/`, update the
commit hash and SHA-256 table above, port any field changes to the subset file
(never renumber), regenerate, and run `pnpm --filter @xrp/bot test`.
