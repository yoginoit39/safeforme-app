import { describe, expect, it } from 'vitest';
import { burn, burnText, inPortion, portionOf, teaspoons } from '../src/engine/portion';
import { explain } from '../src/engine/explain';
import { computeScore } from '../src/engine/score';
import { computeVerdict, healthConcerns } from '../src/engine/verdict';
import { EMPTY_PROFILE, type ProductData } from '../src/types';

const spread = (extra: Partial<ProductData> = {}): ProductData => ({
  name: 'Hazelnut spread', allergens: [], traces: [], labels: [], source: 'openfoodfacts',
  ingredientsText: 'sugar, palm oil, hazelnuts, cocoa',
  nutriments: { sugars: 56.3, saturatedFat: 10.6, kcal: 539, salt: 0.1 },
  ...extra,
});
const insightsOf = (p: ProductData, profile = EMPTY_PROFILE) => explain(p, profile, computeVerdict(p, profile), computeScore(p, profile)).insights;

describe('amounts in a serving', () => {
  it('uses the serving the pack names, and has none when the database gives no weight', () => {
    expect(portionOf(spread())).toBeNull();
    expect(portionOf(spread({ servingGrams: 0 }))).toBeNull();
    expect(portionOf(spread({ servingGrams: 37, servingText: '2 tbsp (37 g)' }))).toEqual({ grams: 37, label: '2 tbsp (37 g)' });
    expect(portionOf(spread({ servingGrams: 15 }))?.label).toBe('15 g');
    expect(inPortion(56.3, { grams: 37, label: '' })).toBe(20.8);
  });

  it('words sugar in teaspoons of about 4 g', () => {
    expect(teaspoons(1)).toBe('less than 1 teaspoon');
    expect(teaspoons(4)).toBe('about 1 teaspoon');
    expect(teaspoons(6)).toBe('about 1.5 teaspoons');
    expect(teaspoons(20.8)).toBe('about 5 teaspoons');
  });

  it('pictures energy as walking and push-ups, and stays quiet for tiny amounts', () => {
    expect(burn(10)).toBeNull();
    expect(burnText(10)).toBe('');
    expect(burn(40)).toEqual({ walk: 'walking for 10 minutes', pushUps: 110 });
    expect(burn(80)).toEqual({ walk: 'walking 1 mile', pushUps: 230 });
    expect(burn(200)).toEqual({ walk: 'walking 2.5 miles', pushUps: 570 });
    expect(burnText(80)).toBe('That is about what walking 1 mile or doing 230 push-ups uses.');
  });
});

describe('the result words amounts per serving when it can', () => {
  it('keeps per 100g when no serving is known', () => {
    const sugar = insightsOf(spread()).find((i) => i.short === 'very high sugar')!;
    expect(sugar.title).toBe('Very high in sugar — 56.3g per 100g');
    expect(sugar.detail).toBe('About 14 teaspoons of sugar in every 100g.');
  });

  it('shows the serving amount, teaspoons and the walk, with per 100g as small print', () => {
    const p = spread({ servingGrams: 37, servingText: '2 tbsp (37 g)' });
    const all = insightsOf(p);
    const sugar = all.find((i) => i.short === 'very high sugar')!;
    expect(sugar.title).toBe('Very high in sugar — 20.8g per serving');
    expect(sugar.detail).toBe('One serving is 2 tbsp (37 g). About 5 teaspoons of sugar. That is about what walking 1 mile or doing 240 push-ups uses. 56.3g per 100g.');
    expect(all.find((i) => i.short === 'high saturated fat')!.title).toBe('High in saturated fat — 3.9g per serving');
    const kcal = all.find((i) => i.short === 'calorie-dense')!;
    expect(kcal.title).toBe('Calorie-dense — 199 kcal per serving');
    expect(kcal.detail).toContain('walking 2.5 miles');
  });

  it('a serving never changes the level: that is still decided per 100g', () => {
    // A tiny serving of a very sugary product is still "very high in sugar".
    const tiny = insightsOf(spread({ servingGrams: 5 }));
    expect(tiny.find((i) => i.short === 'very high sugar')!.title).toBe('Very high in sugar — 2.8g per serving');
    expect(tiny.map((i) => i.short)).toEqual(insightsOf(spread()).map((i) => i.short));
  });

  it('the sugar reason in the verdict follows the serving too', () => {
    const profile = { ...EMPTY_PROFILE, watch: ['low-sugar'] };
    expect(healthConcerns(spread(), profile)[0]).toBe('Very high in sugar for your low-sugar goal — 56.3g per 100g, about 14 teaspoons.');
    expect(healthConcerns(spread({ servingGrams: 37 }), profile)[0]).toBe('Very high in sugar for your low-sugar goal — 20.8g per serving, about 5 teaspoons (56.3g per 100g).');
  });
});
