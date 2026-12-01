import { describe, expect, it } from 'vitest';
import { compareKey, sameProduct, whyNotComparable } from '../src/engine/compare';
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

  it('two label photos with the same default name are different products when their ingredients differ', () => {
    const a = product({ barcode: undefined, source: 'photo', name: 'Label photo', ingredientsText: 'oats, honey' });
    const b = product({ barcode: undefined, source: 'photo', name: 'Label photo', ingredientsText: 'rice, salt' });
    expect(sameProduct(a, b)).toBe(false);
    expect(compareKey(a)).not.toBe(compareKey(b));
    expect(whyNotComparable(a, b)).toBeNull();
    // The very same photo read twice is still one product.
    expect(sameProduct(a, product({ barcode: undefined, source: 'photo', name: 'Label photo', ingredientsText: 'Oats,  honey' }))).toBe(true);
  });

  it('a label photo, a name-search hit and a barcode scan can sit on either side', () => {
    const photo = product({ barcode: undefined, source: 'photo', name: 'Label photo' });
    const searched = product({ barcode: '777777', name: 'Found By Name' });
    const usda = product({ barcode: '888888', source: 'usda' });
    for (const [a, b] of [[photo, searched], [searched, photo], [photo, usda], [usda, searched]]) expect(whyNotComparable(a, b)).toBeNull();
  });

  it('two label photos without barcodes are different products when their names differ', () => {
    const a = product({ barcode: undefined, source: 'photo', name: 'Label photo A' });
    const b = product({ barcode: undefined, source: 'photo', name: 'Label photo B' });
    expect(sameProduct(a, b)).toBe(false);
  });
});
