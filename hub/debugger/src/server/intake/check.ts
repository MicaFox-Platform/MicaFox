import { Compile } from "typebox/compile";

import { breakpointStatusMessage, MAX_STATUS_MESSAGE_LENGTH } from "../../schema/index.js";
import { parseWireId } from "../delivery/index.js";

const validator = Compile(breakpointStatusMessage);

/** Why a status is dropped before it is looked up. */
export type CheckFailure = "invalid" | "malformed-id";

/** A status that passed the checks that need nothing but itself. */
export interface CheckedStatus {
  breakpointId: string;
  generation: number;
  status: string;
  message: string | undefined;
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

// A cut must not leave half of a surrogate pair, which Postgres cannot store
const cutMessage = (message: string): string => {
  if (message.length <= MAX_STATUS_MESSAGE_LENGTH) {
    return message;
  }
  const end = isHighSurrogate(message.charCodeAt(MAX_STATUS_MESSAGE_LENGTH - 1))
    ? MAX_STATUS_MESSAGE_LENGTH - 1
    : MAX_STATUS_MESSAGE_LENGTH;
  return message.slice(0, end);
};

/** Checks a `breakpointStatus` against its schema and takes its wire id apart. */
export const checkStatus = (message: unknown): CheckedStatus | { failure: CheckFailure } => {
  if (!validator.Check(message)) {
    return { failure: "invalid" };
  }
  const wireId = parseWireId(message.breakpointId);
  if (wireId === undefined) {
    return { failure: "malformed-id" };
  }
  return {
    ...wireId,
    status: message.status,
    message: message.message === undefined ? undefined : cutMessage(message.message),
  };
};
