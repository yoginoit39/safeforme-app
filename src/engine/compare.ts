import type { ProductData, ProductKind } from '../types';
import { pinKey } from './pinned';

/**
 * Comparing two products side by side. Pure and deterministic: no network, no AI.
 * It lines facts up; it never picks one product over the other.
 */

const kindOf = (p: ProductData): ProductKind => p.kind ?? 'food';

const KIND_NOUN: Record<ProductKind, string> = { food: 'a food', beauty: 'a cosmetic', petfood: 'a pet food', supplement: 'a supplement', medicine: 'a medicine' };

/**
 * What tells two products apart on the compare screen. A barcode does; a label photo without one
 * has only a name such as "Label photo", so what was read from it counts too.
 */
export const compareKey = (p: ProductData): string => (p.barcode ? pinKey(p) : `${pinKey(p)}:${(p.ingredientsText ?? '').toLowerCase().replace(/\s+/g, ' ').trim()}`);

/** True when both are the same product (same barcode, or the same label photo). */
export const sameProduct = (a: ProductData, b: ProductData): boolean => compareKey(a) === compareKey(b);

/**
 * Only like is compared with like. Returns null when the two can be compared,
 * otherwise a sentence saying why not.
 */
export function whyNotComparable(a: ProductData, b: ProductData): string | null {
  const ka = kindOf(a);
  const kb = kindOf(b);
  if (ka === 'medicine' || kb === 'medicine') {
    return 'Greenlit does not compare medicines. It only shows what a medicine’s label says. A pharmacist can help you choose between two.';
  }
  if (sameProduct(a, b)) return 'These are the same product, so there is nothing to compare.';
  if (ka !== kb) {
    return `${a.name} is ${KIND_NOUN[ka]} and ${b.name} is ${KIND_NOUN[kb]}. They are checked in different ways, so putting them side by side would not tell you anything. Pick two of the same kind.`;
  }
  return null;
}
