import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initialRanks, rankBetween } from '../src/common/lib/rank.ts';

describe('rankBetween', () => {
  it('places a first card', () => {
    const rank = rankBetween(undefined, undefined);
    assert.ok(rank.length > 0);
  });

  it('sorts a new rank after the card above it', () => {
    const first = rankBetween(undefined, undefined);
    const second = rankBetween(first, undefined);
    assert.ok(second > first, `${second} should sort after ${first}`);
  });

  it('sorts a new rank before the card below it', () => {
    const last = rankBetween(undefined, undefined);
    const before = rankBetween(undefined, last);
    assert.ok(before < last, `${before} should sort before ${last}`);
  });

  it('lands strictly between two neighbours', () => {
    const [a, b] = initialRanks(2);
    const middle = rankBetween(a, b);
    assert.ok(a < middle && middle < b, `${a} < ${middle} < ${b}`);
  });

  /**
   * The property that matters: a card can be dropped between the same two
   * neighbours indefinitely without the list needing to be renumbered.
   */
  it('survives repeated insertion at the same point', () => {
    let low = 'a';
    const high = 'b';
    for (let i = 0; i < 60; i += 1) {
      const next = rankBetween(low, high);
      assert.ok(low < next && next < high, `iteration ${i}: ${low} < ${next} < ${high}`);
      low = next;
    }
  });

  it('keeps a generated list in order', () => {
    const ranks = initialRanks(40);
    const sorted = [...ranks].sort();
    assert.deepEqual(ranks, sorted);
  });

  it('refuses an impossible range', () => {
    assert.throws(() => rankBetween('b', 'a'));
  });
});
