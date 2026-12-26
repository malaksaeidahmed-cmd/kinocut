/**
 * Generic Least-Recently-Used (LRU) resource pool for keeping active media decoders bounded
 * on heavy 50+ clip timelines so browser GPU/RAM never overflows.
 */
export class LRUResourcePool<T> {
  private map = new Map<string, T>();
  private readonly maxSize: number;
  private readonly onEvict?: (key: string, value: T) => void;

  constructor(maxSize = 6, onEvict?: (key: string, value: T) => void) {
    this.maxSize = Math.max(1, maxSize);
    this.onEvict = onEvict;
  }

  public get(key: string): T | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Refresh recency order
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  public set(key: string, value: T): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!;
      if (prev !== value) {
        this.onEvict?.(key, prev);
      }
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.enforceLimit();
  }

  public delete(key: string): boolean {
    const val = this.map.get(key);
    if (val === undefined) return false;
    this.map.delete(key);
    this.onEvict?.(key, val);
    return true;
  }

  /**
   * Prunes any cached resource NOT in the active keepSet when pool size exceeds keepCapacity.
   */
  public pruneOutside(keepSet: Set<string>, keepCapacity = this.maxSize): number {
    let evicted = 0;
    for (const [key, value] of Array.from(this.map.entries())) {
      if (this.map.size <= keepCapacity && keepSet.has(key)) continue;
      if (!keepSet.has(key)) {
        this.map.delete(key);
        this.onEvict?.(key, value);
        evicted++;
      }
    }
    return evicted;
  }

  public clear(): void {
    for (const [key, value] of Array.from(this.map.entries())) {
      this.onEvict?.(key, value);
    }
    this.map.clear();
  }

  public get size(): number {
    return this.map.size;
  }

  public get capacity(): number {
    return this.maxSize;
  }

  public keys(): string[] {
    return Array.from(this.map.keys());
  }

  private enforceLimit(): void {
    while (this.map.size > this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.onEvict?.(oldestKey, oldestVal);
    }
  }
}

/**
 * Determines which video asset IDs are active or within the prefetch lookahead window
 * around the current playhead time.
 */
export function getNearbyVideoAssetIds(
  clips: Array<{ assetId?: string; type: string; startTime: number; duration: number }>,
  currentTime: number,
  windowSec = 4.5
): Set<string> {
  const active = new Set<string>();
  const minT = currentTime - windowSec;
  const maxT = currentTime + windowSec;
  for (const clip of clips) {
    if (!clip.assetId || clip.type !== 'video') continue;
    const clipEnd = clip.startTime + clip.duration;
    if (clipEnd >= minT && clip.startTime <= maxT) {
      active.add(clip.assetId);
    }
  }
  return active;
}
