---
"@micafox/sdk": patch
---

Harden the connector and the logger. A millisecond option above `2147483647`, which a timer cannot take, is invalid and gets its default, and `batch.maxBytes` stays within the frame size a hub accepts. An option group passed as an array, or as a revoked Proxy, gets a warning and its defaults. A WebSocket protocol error before `welcome` is logged as an error and retried after the longest delay. Log lines of different errors are no longer counted as repeats of the first, a handler that throws on every message is logged once in full, and an invalid `logLevel` or `logger` option is reported once. The logger keeps the code and stack of errors from other realms, never throws when a host replaces `setTimeout`, and writes "repeated 1 time".
