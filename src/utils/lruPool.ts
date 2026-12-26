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

  private protectedKeys = new Set<string>();

  public setProtectedKeys(keys: Set<string>): void {
    this.protectedKeys = new Set(keys);
  }

  /**
   * Prunes cached resources NOT in the active keepSet. Never evicts keys in keepSet
   * or currently protected active playhead keys.
   */
  public pruneOutside(keepSet: Set<string>, keepCapacity = this.maxSize): number {
    let evicted = 0;
    for (const [key, value] of Array.from(this.map.entries())) {
      if (keepSet.has(key) || this.protectedKeys.has(key)) continue;
      if (this.map.size <= keepCapacity && keepCapacity === 0) continue;
      this.map.delete(key);
      this.onEvict?.(key, value);
      evicted++;
    }
    return evicted;
  }

  public clear(): void {
    for (const [key, value] of Array.from(this.map.entries())) {
      this.onEvict?.(key, value);
    }
    this.map.clear();
    this.protectedKeys.clear();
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

  public entries(): Array<[string, T]> {
    return Array.from(this.map.entries());
  }

  private enforceLimit(): void {
    while (this.map.size > this.maxSize) {
      // Prefer evicting the oldest non-protected key so active playhead decoders are never destroyed
      let candidateKey: string | undefined;
      for (const key of this.map.keys()) {
        if (!this.protectedKeys.has(key)) {
          candidateKey = key;
          break;
        }
      }
      if (candidateKey === undefined) {
        // All keys are currently active under the playhead; allow temporary headroom until playhead moves
        break;
      }
      const oldestVal = this.map.get(candidateKey)!;
      this.map.delete(candidateKey);
      this.onEvict?.(candidateKey, oldestVal);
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
