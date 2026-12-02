import { createConcurrencyLimit } from "./limit.js";
import { CURRENT_PARAMS, decoyHash, hashWithScrypt, isWeakerThanCurrent, matchesScrypt } from "./scrypt.js";
import type { Params } from "./scrypt.js";

const MAX_CONCURRENT_HASHES = 4;
const MAX_WAITING_HASHES = 256;

/** The result of checking a password. */
export interface PasswordCheck {
  matches: boolean;
  /** The stored hash is weaker than a new one: replace it with `hash()` while the password is at hand. */
  needsRehash: boolean;
}

/** Hashes and checks passwords with scrypt, at most 4 at once. */
export interface PasswordHasher {
  hash: (password: string) => Promise<string>;
  /** Checks against `stored`, or against a decoy when there is none, which takes as long and never matches. */
  check: (password: string, stored: string | undefined) => Promise<PasswordCheck>;
}

/**
 * Builds the hasher; its limit is shared by everything that calls it. The hub never passes `params`: it hashes with
 * the parameters of docs/architecture/hub/access.md#logging-in. Tests that log in many times give cheaper ones.
 */
export const createPasswordHasher = (params: Params = CURRENT_PARAMS): PasswordHasher => {
  const limit = createConcurrencyLimit(MAX_CONCURRENT_HASHES, MAX_WAITING_HASHES);
  return {
    hash: async (password) => await limit.run(async () => await hashWithScrypt(password, params)),
    check: async (password, stored) =>
      await limit.run(async () => {
        const matches = await matchesScrypt(password, stored ?? decoyHash(params));
        const isReal = stored !== undefined;
        return { matches: isReal && matches, needsRehash: isReal && isWeakerThanCurrent(stored, params) };
      }),
  };
};
