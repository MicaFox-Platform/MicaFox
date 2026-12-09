# @micafox/sdk

## 0.1.2

### Patch Changes

- [#150](https://github.com/MicaFox-Platform/MicaFox/pull/150) [`1d4fb22`](https://github.com/MicaFox-Platform/MicaFox/commit/1d4fb22dd5dcb353d592cbc6987330731623a861) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - Harden the connector and the logger. A millisecond option above `2147483647`, which a timer cannot take, is invalid and gets its default, and `batch.maxBytes` stays within the frame size a hub accepts. An option group passed as an array, or as a revoked Proxy, gets a warning and its defaults. A WebSocket protocol error before `welcome` is logged as an error and retried after the longest delay. Log lines of different errors are no longer counted as repeats of the first, a handler that throws on every message is logged once in full, and an invalid `logLevel` or `logger` option is reported once. The logger keeps the code and stack of errors from other realms, never throws when a host replaces `setTimeout`, and writes "repeated 1 time".
- Updated dependencies [[`e404b2d`](https://github.com/MicaFox-Platform/MicaFox/commit/e404b2da98704b3cbf8be50c40d2080dfe14318c)]:
  - @micafox/protocol@0.1.2

## 0.1.1

### Patch Changes

- [#107](https://github.com/MicaFox-Platform/MicaFox/pull/107) [`2e70335`](https://github.com/MicaFox-Platform/MicaFox/commit/2e703352a29144fe9bed95354247c005f79c0c60) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - No code changes: published through npm trusted publishing (OIDC)
- Updated dependencies [[`2e70335`](https://github.com/MicaFox-Platform/MicaFox/commit/2e703352a29144fe9bed95354247c005f79c0c60)]:
  - @micafox/protocol@0.1.1

## 0.1.0

### Minor Changes

- [#100](https://github.com/MicaFox-Platform/MicaFox/pull/100) [`27e28b3`](https://github.com/MicaFox-Platform/MicaFox/commit/27e28b34b7f8cbf0a59bf5887f9fd1512d9f0455) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - Initial release

### Patch Changes

- Updated dependencies [[`27e28b3`](https://github.com/MicaFox-Platform/MicaFox/commit/27e28b34b7f8cbf0a59bf5887f9fd1512d9f0455)]:
  - @micafox/protocol@0.1.0
