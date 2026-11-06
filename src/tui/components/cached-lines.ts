// The TUI re-renders the full component tree every frame (pi-tui has no
// framework-level caching; its Text/Markdown leaves each memoize
// internally). Any component that COMPUTES its lines in render() — wrapping,
// diffing — must therefore cache, or that work re-runs at frame rate for
// the whole transcript. This base centralizes the memo: subclasses declare
// their mutable inputs once in cacheKey() instead of clearing a cache from
// every mutator, so a missed dependency is reviewable in one place next to
// computeLines(). See cached-lines.test.ts for the contract tests.

import { type Component } from "@earendil-works/pi-tui";

function sameKey(
  previous: readonly unknown[],
  current: readonly unknown[],
): boolean {
  return (
    previous.length === current.length &&
    previous.every((value, index) => Object.is(value, current[index]))
  );
}

/**
 * One cached value, recomputed only when its key changes; repeat reads
 * return the cached value by reference. Lets a component share one
 * rendering between its lines and another reader.
 */
export class Memo<Value> {
  private cached?: { readonly key: readonly unknown[]; readonly value: Value };

  /** `key`: every input `compute` reads (the width included),
   *  shallow-compared with Object.is. */
  get(key: readonly unknown[], compute: () => Value): Value {
    const cached = this.cached;
    if (cached !== undefined && sameKey(cached.key, key)) {
      return cached.value;
    }
    const value = compute();
    this.cached = { key, value };
    return value;
  }

  clear(): void {
    this.cached = undefined;
  }
}

/**
 * A leaf component whose lines are recomputed only when its declared inputs
 * or the width change. render() returns the cached array by reference, so
 * repeat renders are identity-stable (the contract tests assert this).
 */
export abstract class CachedLinesComponent implements Component {
  private readonly lines = new Memo<string[]>();

  /** Every mutable input computeLines reads, shallow-compared with
   *  Object.is. Immutable-input components return []. */
  protected abstract cacheKey(): readonly unknown[];

  protected abstract computeLines(width: number): string[];

  /** Force a recompute even with an unchanged key (external state such as
   *  terminal capabilities may have changed). */
  invalidate(): void {
    this.lines.clear();
  }

  render(width: number): string[] {
    return this.lines.get([width, ...this.cacheKey()], () =>
      this.computeLines(width),
    );
  }
}
