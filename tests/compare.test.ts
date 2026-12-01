import { describe, expect, it } from 'vitest';
import { sameProduct, whyNotComparable } from '../src/engine/compare';
import type { ProductData } from '../src/types';

export const product = (over: Partial<ProductData> = {}): ProductData => ({
  barcode: '111111', name: 'Oat Bar', ingredientsText: 'oats, sugar', allergens: [], traces: [], labels: [], source: 'openfoodfacts', ...over,
});

describe('only like is compared with like', () => {
  const food = product();
  const otherFood = product({ barcode: '222222', name: 'Rice Cake' });

  it('two different foods can be compared', () => {
    expect(whyNotComparable(food, otherFood)).toBeNull();
  });

  it.each(['beauty', 'petfood', 'supplement'] as const)('two %s products can be compared', (kind) => {
    expect(whyNotComparable(product({ kind }), product({ kind, barcode: '333333' }))).toBeNull();
  });

  it('a food and a cosmetic are not compared, and the reason names both', () => {
    const why = whyNotComparable(food, product({ barcode: '444444', name: 'Night Cream', kind: 'beauty' }));
    expect(why).toContain('Oat Bar is a food');
    expect(why).toContain('Night Cream is a cosmetic');
  });

  it('every mixed pair is refused', () => {
    const kinds = ['food', 'beauty', 'petfood', 'supplement'] as const;
    for (const a of kinds) for (const b of kinds) {
      const why = whyNotComparable(product({ kind: a }), product({ kind: b, barcode: '999999' }));
      expect(why === null).toBe(a === b);
    }
  });

  it('medicines are never compared, even with each other', () => {
    const med = product({ kind: 'medicine', barcode: '555555' });
    expect(whyNotComparable(med, product({ kind: 'medicine', barcode: '666666' }))).toMatch(/does not compare medicines/);
    expect(whyNotComparable(food, med)).toMatch(/pharmacist/);
  });

  it('a product is not compared with itself', () => {
    expect(sameProduct(food, product())).toBe(true);
    expect(whyNotComparable(food, product())).toMatch(/same product/);
  });

  it('two label photos without barcodes are different products when their names differ', () => {
    const a = product({ barcode: undefined, source: 'photo', name: 'Label photo A' });
    const b = product({ barcode: undefined, source: 'photo', name: 'Label photo B' });
    expect(sameProduct(a, b)).toBe(false);
  });
});
