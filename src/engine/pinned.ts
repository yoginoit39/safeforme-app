import type { ProductData } from '../types';

/**
 * "My products": things the user buys again and again, pinned so they are kept for good
 * (the history only holds the last 20 scans) and so the app can keep an eye on them.
 */

export type Pinned = {
  product: ProductData;
  pinnedAt: number;
  /** When this product was last re-checked. */
  checkedAt?: number;
  /** The recall already reported for it, so the same notice is not reported twice. */
  recallSeen?: string;
};

export type Alert = {
  id: string;
  key: string;
  name: string;
  kind: 'recall' | 'recipe';
  text: string;
  time: number;
};

/** What identifies a pinned product: its barcode, or its name when a label photo has none. */
export const pinKey = (p: ProductData): string => (p.barcode ? `b:${p.barcode}` : `n:${p.source}:${p.name.toLowerCase().trim()}`);
