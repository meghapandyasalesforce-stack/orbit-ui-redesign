/**
 * Lexicographic ranks for backlog and board ordering.
 *
 * Dragging a card must not renumber the list — with a few thousand issues that
 * is a few thousand writes and a lock on the board. Instead each card holds a
 * string key, and dropping between two cards mints a key that sorts between
 * them. Only the dragged row is written.
 */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const MIN = ALPHABET[0];
const MAX = ALPHABET[ALPHABET.length - 1];

function charAt(value: string, index: number): string {
  return index < value.length ? value[index] : MIN;
}

/** A key strictly between `before` and `after`. Either side may be undefined. */
export function rankBetween(before?: string | null, after?: string | null): string {
  const lower = before ?? '';
  const upper = after ?? '';

  if (upper && lower && lower >= upper) {
    throw new Error(`Cannot rank between "${lower}" and "${upper}"`);
  }

  let result = '';
  let index = 0;

  for (;;) {
    const lowerChar = charAt(lower, index);
    const upperChar = upper && index < upper.length ? upper[index] : MAX;

    if (lowerChar === upperChar) {
      result += lowerChar;
      index += 1;
      continue;
    }

    const lowerPos = ALPHABET.indexOf(lowerChar);
    const upperPos = ALPHABET.indexOf(upperChar);

    if (upperPos - lowerPos > 1) {
      return result + ALPHABET[Math.floor((lowerPos + upperPos) / 2)];
    }

    // Adjacent characters: keep the lower one and go a digit deeper.
    result += lowerChar;
    index += 1;

    // Walk past any trailing minimums on the lower bound before splitting.
    for (;;) {
      const next = charAt(lower, index);
      const nextPos = ALPHABET.indexOf(next);
      if (nextPos < ALPHABET.length - 1) {
        return result + ALPHABET[Math.floor((nextPos + ALPHABET.length) / 2)];
      }
      result += next;
      index += 1;
    }
  }
}

/** Evenly spaced starting ranks, used by the seed and by bulk import. */
export function initialRanks(count: number): string[] {
  const ranks: string[] = [];
  let previous: string | undefined;
  for (let i = 0; i < count; i += 1) {
    previous = rankBetween(previous, undefined);
    ranks.push(previous);
  }
  return ranks;
}
