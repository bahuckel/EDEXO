/**
 * The first `limit` items by `compare`, in order, of however many are added: what sorting them all and cutting the
 * list would give (equal ones in the order they came), without holding or sorting them all. For the carriers list,
 * which shows a hundred of 91,000.
 */
export function firstBy<T>(limit: number, compare: (a: T, b: T) => number): { add(item: T): void; list(): T[] } {
  let kept: T[] = [];
  /** Once there are `limit`: the last of them, which a new item has to come before. */
  let last: T | undefined;
  const cut = () => {
    kept.sort(compare);
    if (kept.length >= limit) {
      kept = kept.slice(0, limit);
      last = kept[limit - 1];
    }
  };
  return {
    add(item) {
      if (last !== undefined && compare(item, last) >= 0) return;
      kept.push(item);
      if (kept.length >= limit * 4) cut();
    },
    list() {
      cut();
      return kept;
    },
  };
}
