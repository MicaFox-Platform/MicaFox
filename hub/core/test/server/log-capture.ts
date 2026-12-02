import { Writable } from "node:stream";

/** A log stream that keeps what the hub writes, for assertions on its lines. */
export interface LogCapture {
  stream: Writable;
  lines: () => Array<Record<string, unknown>>;
  text: () => string;
  /** Forgets what was written, for a log that outlives one test. */
  clear: () => void;
}

export const captureLog = (): LogCapture => {
  const written: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      written.push(chunk.toString());
      done();
    },
  });
  return {
    stream,
    text: () => written.join(""),
    clear: () => {
      written.length = 0;
    },
    lines: () =>
      written
        .join("")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
};
