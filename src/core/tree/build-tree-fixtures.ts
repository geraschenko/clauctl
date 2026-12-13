/** Fixtures for tests that build a tree from entries they expect to be
 *  valid. */

/** An `onInvalid` for `buildTree` that fails the test. */
export const failOnInvalid = (message: string): never => {
  throw new Error(`unexpected onInvalid: ${message}`);
};
