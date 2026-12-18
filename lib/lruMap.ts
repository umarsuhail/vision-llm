/**
 * A small least-recently-used cache for the browser. A Map keeps keys in insertion order,
 * so moving a key to the end on each read or write leaves the oldest one first.
 * Replaces the lru-cache package on the page, which added about 5.6 KB (gzip) of JS
 * for the three methods used here.
 */
export class LruMap<K, V> {
  readonly #max: number;
  readonly #map = new Map<K, V>();

  constructor(max: number) {
    if (!Number.isInteger(max) || max < 1) throw new RangeError('LruMap size must be a whole number of at least 1');
    this.#max = max;
  }

  get size(): number {
    return this.#map.size;
  }

  get(key: K): V | undefined {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key) as V;
    this.#map.delete(key);
    this.#map.set(key, value);
    return value;
  }

  set(key: K, value: V): this {
    this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#max) this.#map.delete(this.#map.keys().next().value as K);
    return this;
  }

  entries(): IterableIterator<[K, V]> {
    return this.#map.entries();
  }
}
