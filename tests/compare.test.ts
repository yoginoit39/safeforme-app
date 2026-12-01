import { describe, expect, it } from 'vitest';
import { alignReasons, allergenReasons, compareKey, factRows, numberRows, reasonTopic, missingList, sameProduct, whyNotComparable } from '../src/engine/compare';
import { computeVerdict } from '../src/engine/verdict';
import { computeBeautyVerdict } from '../src/engine/beauty';
import { EMPTY_PROFILE, type Profile } from '../src/types';
import { mapOffProduct } from '../src/data/off';
import { mapUsdaFood } from '../src/data/usda';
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

describe('an allergen from the profile is picked out of the verdict', () => {
  const me = (over: Partial<Profile>): Profile => ({ ...EMPTY_PROFILE, ...over });
  const milky = product({ name: 'Milk Chocolate', ingredientsText: 'sugar, cocoa butter, whole milk powder, pork gelatine', allergens: ['milk'] });
  const traces = product({ name: 'Dark Bar', ingredientsText: 'cocoa, sugar. May contain traces of peanuts.' });
  const clean = product({ name: 'Rice Cake', ingredientsText: 'rice, salt' });

  it('finds the allergen reason, and only that one', () => {
    const profile = me({ allergies: ['milk'], rules: ['halal'] });
    const v = computeVerdict(milky, profile);
    expect(v.level).toBe('not-safe');
    expect(v.reasons.length).toBeGreaterThan(1); // milk and pork
    const hits = allergenReasons(v, profile);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/milk/i);
  });

  it('counts "may contain traces"', () => {
    const profile = me({ allergies: ['peanuts'] });
    expect(allergenReasons(computeVerdict(traces, profile), profile)).toEqual(['May contain traces of peanuts.']);
  });

  it('counts celiac disease and lactose, which are set as rules', () => {
    const celiac = me({ rules: ['celiac'] });
    const wheat = product({ ingredientsText: 'wheat flour, water', allergens: ['gluten'] });
    expect(allergenReasons(computeVerdict(wheat, celiac), celiac)).toHaveLength(1);
    const lactose = me({ rules: ['lactose'] });
    expect(allergenReasons(computeVerdict(milky, lactose), lactose)).toHaveLength(1);
  });

  it('counts a fragrance allergy on a cosmetic', () => {
    const profile = me({ skin: ['fragrance'] });
    const cream = product({ kind: 'beauty', ingredientsText: 'aqua, glycerin, parfum' });
    const v = computeBeautyVerdict(cream, profile);
    expect(allergenReasons(v, profile)).toHaveLength(1);
  });

  it('a rule that is not an allergy is not reported as an allergen', () => {
    const profile = me({ rules: ['halal'] });
    const v = computeVerdict(milky, profile);
    expect(v.level).toBe('not-safe');
    expect(allergenReasons(v, profile)).toEqual([]);
  });

  it('nothing is reported for a product that was not flagged, or a profile with no allergy', () => {
    const profile = me({ allergies: ['milk'] });
    expect(allergenReasons(computeVerdict(clean, profile), profile)).toEqual([]);
    expect(allergenReasons(computeVerdict(milky, EMPTY_PROFILE), EMPTY_PROFILE)).toEqual([]);
  });

  it('knows when a product has no ingredient list', () => {
    expect(missingList(product({ ingredientsText: undefined }))).toBe(true);
    expect(missingList(product({ ingredientsText: '  ' }))).toBe(true);
    expect(missingList(clean)).toBe(false);
  });
});

describe('reasons are lined up by subject', () => {
  it('puts the same subject on the same row', () => {
    const rows = alignReasons(
      ['Contains milk.', 'Very high in sugar for your low-sugar goal — 56g per 100g, about 14 teaspoons.'],
      ['High in sugar for your low-sugar goal — 11g per 100g, about 3 teaspoons.', 'Contains pork (gelatine) — not halal.'],
    );
    expect(rows).toEqual([
      { a: 'Very high in sugar for your low-sugar goal — 56g per 100g, about 14 teaspoons.', b: 'High in sugar for your low-sugar goal — 11g per 100g, about 3 teaspoons.', same: false },
      { a: 'Contains milk.', b: undefined, same: false },
      { b: 'Contains pork (gelatine) — not halal.', same: false },
    ]);
  });

  it('marks a reason both products share word for word', () => {
    expect(alignReasons(['Contains milk.'], ['Contains milk.'])).toEqual([{ a: 'Contains milk.', b: 'Contains milk.', same: true }]);
  });

  it('never drops or doubles a reason', () => {
    const a = ['Contains milk.', 'Contains milk — a source of lactose.', 'Something unusual.'];
    const b = ['May contain traces of milk.', 'Another unusual thing.'];
    const rows = alignReasons(a, b);
    expect(rows.map((r) => r.a).filter(Boolean).sort()).toEqual([...a].sort());
    expect(rows.map((r) => r.b).filter(Boolean).sort()).toEqual([...b].sort());
    // Unrelated reasons are not forced onto one row.
    expect(rows.find((r) => r.a === 'Something unusual.')?.b).toBeUndefined();
  });

  it('gives no rows when neither product was flagged', () => {
    expect(alignReasons([], [])).toEqual([]);
  });

  it('tells similar words apart', () => {
    expect(reasonTopic('Contains shellfish.')).toBe('shellfish');
    expect(reasonTopic('Contains fish.')).toBe('fish');
    expect(reasonTopic('Contains peanuts.')).toBe('peanuts');
    expect(reasonTopic('Contains tree nuts.')).toBe('nuts');
    expect(reasonTopic('Not vegetarian.')).toBe('vegetarian');
    expect(reasonTopic('Something else entirely.')).toBeNull();
  });
});

describe('the numbers, side by side', () => {
  const me = (over: Partial<Profile>) => [{ name: 'You', profile: { ...EMPTY_PROFILE, ...over } }];
  const sweet = product({ name: 'Sweet', nutriments: { sugars: 40, salt: 0.1, protein: 5, kcal: 500 }, servingGrams: 30, servingText: '2 cookies (30 g)' });
  const plain = product({ barcode: '222222', name: 'Plain', nutriments: { sugars: 4, salt: 1.2, protein: 12, kcal: 350 } });

  it('marks nothing when the profile makes no direction matter', () => {
    const { matter, other } = numberRows(sweet, plain, me({}));
    expect(matter).toEqual([]);
    expect(other.map((r) => r.key)).toEqual(['sugars', 'salt', 'kcal', 'protein']);
    expect(other.every((r) => r.mark === undefined && r.wants === undefined)).toBe(true);
  });

  it('marks the lower sugar for someone watching sugar, and only sugar', () => {
    const { matter, other } = numberRows(sweet, plain, me({ watch: ['sugar-strict'] }));
    expect(matter).toHaveLength(1);
    expect(matter[0]).toMatchObject({ key: 'sugars', a: 40, b: 4, wants: 'lower', mark: 'b', for: ['You'] });
    expect(other.every((r) => r.mark === undefined)).toBe(true);
  });

  it('marks the higher protein for someone building muscle', () => {
    const row = numberRows(sweet, plain, me({ goal: 'build-muscle' })).matter[0];
    expect(row).toMatchObject({ key: 'protein', wants: 'higher', mark: 'b' });
  });

  it('marks lower salt, energy and fat for the profiles that care', () => {
    const rows = numberRows(sweet, plain, me({ watch: ['low-salt'], goal: 'lose-weight' })).matter;
    expect(rows.map((r) => [r.key, r.mark])).toEqual([['salt', 'a'], ['kcal', 'b']]);
  });

  it('gives per serving only where the product has a serving size', () => {
    const row = numberRows(sweet, plain, me({})).other[0];
    expect(row.aServing).toBe(12); // 40 g per 100 g, 30 g serving
    expect(row.bServing).toBeUndefined();
  });

  it('marks nothing when the numbers are equal or one is missing', () => {
    const same = product({ barcode: '333333', nutriments: { sugars: 40 } });
    expect(numberRows(sweet, same, me({ watch: ['low-sugar'] })).matter[0].mark).toBeUndefined();
    const none = product({ barcode: '444444', nutriments: { salt: 1 } });
    const row = numberRows(sweet, none, me({ watch: ['low-sugar'] })).matter[0];
    expect(row.b).toBeUndefined();
    expect(row.mark).toBeUndefined();
  });

  it('never marks a product that has no ingredient list', () => {
    const noList = product({ barcode: '555555', ingredientsText: undefined, nutriments: { sugars: 1 } });
    expect(numberRows(sweet, noList, me({ watch: ['low-sugar'] })).matter[0].mark).toBeUndefined();
    // The other one can still be marked when it is the lower one.
    const high = product({ barcode: '666666', ingredientsText: undefined, nutriments: { sugars: 90 } });
    expect(numberRows(sweet, high, me({ watch: ['low-sugar'] })).matter[0].mark).toBe('a');
  });

  it('names whose profile makes a number matter, across the family', () => {
    const people = [{ name: 'You', profile: EMPTY_PROFILE }, { name: 'Dad', profile: { ...EMPTY_PROFILE, watch: ['low-salt'] } }];
    const { matter } = numberRows(sweet, plain, people);
    expect(matter).toHaveLength(1);
    expect(matter[0]).toMatchObject({ key: 'salt', for: ['Dad'], mark: 'a' });
  });

  it('shows caffeine in milligrams', () => {
    const cola = product({ nutriments: { caffeine: 0.01 } });
    const tea = product({ barcode: '777777', nutriments: { caffeine: 0.02 } });
    const row = numberRows(cola, tea, me({ watch: ['no-caffeine'] })).matter[0];
    expect(row).toMatchObject({ a: 10, b: 20, unit: 'mg', mark: 'a' });
  });

  it('lines up supplement facts by name, with nothing marked', () => {
    const one = product({ kind: 'supplement', supplement: { facts: [{ name: 'Vitamin C (as ascorbic acid)', amount: 500, unit: 'mg' }, { name: 'Zinc', amount: 10, unit: 'mg' }], blends: [] } });
    const two = product({ kind: 'supplement', barcode: '888888', supplement: { facts: [{ name: 'Iron', amount: 18, unit: 'mg' }, { name: 'Vitamin C', amount: 1000, unit: 'mg' }], blends: [] } });
    expect(factRows(one, two)).toEqual([
      { label: 'Vitamin C', a: '500 mg', b: '1000 mg' },
      { label: 'Zinc', a: '10 mg' },
      { label: 'Iron', b: '18 mg' },
    ]);
  });
});

describe('serving sizes are read from the databases', () => {
  it('Open Food Facts: grams and the pack wording', () => {
    const p = mapOffProduct('1', { product_name: 'Cola', serving_quantity: '330', serving_size: '1 portion (330 ml)' });
    expect(p.servingGrams).toBe(330);
    expect(p.servingText).toBe('1 portion (330 ml)');
  });

  it('Open Food Facts: a missing or absurd serving is left out', () => {
    expect(mapOffProduct('1', { product_name: 'X' }).servingGrams).toBeUndefined();
    expect(mapOffProduct('1', { product_name: 'X', serving_quantity: 0 }).servingGrams).toBeUndefined();
    expect(mapOffProduct('1', { product_name: 'X', serving_quantity: 50000 }).servingGrams).toBeUndefined();
  });

  it('USDA: grams or millilitres only', () => {
    const p = mapUsdaFood('1', { description: 'CEREAL', servingSize: 20, servingSizeUnit: 'GRM', householdServingFullText: '3/4 cup (20g)' });
    expect(p.servingGrams).toBe(20);
    expect(p.servingText).toBe('3/4 cup (20g)');
    expect(mapUsdaFood('1', { description: 'CEREAL', servingSize: 1, servingSizeUnit: 'OZ' }).servingGrams).toBeUndefined();
  });
});
