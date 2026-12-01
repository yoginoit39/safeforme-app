import { describe, expect, it } from 'vitest';
import { shareCard } from '../src/share';
import type { ProductData } from '../src/types';

const base = (extra: Partial<ProductData>): ProductData => ({ name: 'Thing', allergens: [], traces: [], labels: [], source: 'openfoodfacts', ...extra });
const cookies = base({
  name: 'Peanut Butter Cookies', brand: 'Acme', kind: 'food', ingredientLangs: ['en'],
  ingredientsText: 'wheat flour, sugar, peanut butter, palm oil, milk powder, egg, salt, rum',
  allergens: ['peanuts', 'milk', 'gluten', 'eggs'], novaGroup: 4, nutriscoreGrade: 'e',
  nutriments: { sugars: 38, salt: 1.1, saturatedFat: 12, fat: 24, protein: 7, kcal: 510 },
});
const text = (p: ProductData) => { const c = shareCard(p); return [c.name, c.brand, c.verdict, ...c.reasons, c.footer].join(' | '); };

describe('the share card', () => {
  it('has the product name, a verdict, at most three reasons and the data source', () => {
    const c = shareCard(cookies);
    expect(c.name).toBe('Peanut Butter Cookies');
    expect(c.brand).toBe('Acme');
    expect(c.verdict).toBeTruthy();
    expect(c.reasons.length).toBeGreaterThan(0);
    expect(c.reasons.length).toBeLessThanOrEqual(3);
    expect(c.footer).toContain('Open Food Facts');
    expect(c.footer).toContain('not personal advice');
  });

  it('cannot contain profile details: it is built from the product alone', () => {
    // The function takes one argument. Whatever the profile is, the card is the same.
    expect(shareCard.length).toBe(1);
    const t = text(cookies).toLowerCase();
    for (const word of ['allergy', 'allergic', 'your ', ' you ', 'for you', 'pregnan', 'vegan', 'vegetarian', 'halal', 'kosher', 'diabet', 'celiac', 'coeliac', 'avoid list', 'profile', 'goal']) {
      expect(t, word).not.toContain(word);
    }
  });

  it('never says a product is safe', () => {
    const products = [
      cookies,
      base({ name: 'Water', kind: 'food', ingredientsText: 'spring water', ingredientLangs: ['en'] }),
      base({ name: 'Mystery' }),
      base({ name: 'Cream', kind: 'beauty', source: 'openbeautyfacts', ingredientsText: 'Aqua, Glycerin, Butylphenyl Methylpropional, Parfum' }),
      base({ name: 'Dog Dinner', kind: 'petfood', source: 'openpetfoodfacts', ingredientsText: 'chicken, rice, onion powder' }),
      base({ name: 'Vitamin D', kind: 'supplement', source: 'dsld', ingredientsText: 'gelatin', supplement: { facts: [{ name: 'Vitamin D', amount: 250, unit: 'mcg' }], blends: [], perDay: 1 } }),
    ];
    for (const p of products) expect(text(p).toLowerCase(), p.name).not.toMatch(/\bsafe\b/);
  });

  it('says what a general check found for each kind of product', () => {
    expect(shareCard(base({ name: 'Mystery' })).verdict).toBe('Check the label');
    expect(shareCard(base({ name: 'Water', kind: 'food', ingredientsText: 'spring water', ingredientLangs: ['en'] })).verdict).toBe('Nothing flagged');
    const cream = shareCard(base({ name: 'Cream', kind: 'beauty', source: 'openbeautyfacts', ingredientsText: 'Aqua, Glycerin, Butylphenyl Methylpropional, Parfum' }));
    expect(cream.reasons.join(' ')).toContain('Lilial');
    const dog = shareCard(base({ name: 'Dog Dinner', kind: 'petfood', source: 'openpetfoodfacts', ingredientsText: 'chicken, rice, onion powder' }));
    expect(dog.verdict).toBe('Flagged');
    expect(dog.reasons.join(' ').toLowerCase()).toContain('onion');
  });

  it('lists the allergens printed on the pack as a fact about the product', () => {
    expect(shareCard(cookies).reasons.join(' ') + shareCard({ ...cookies, nutriments: undefined, novaGroup: undefined, nutriscoreGrade: undefined, ingredientsText: 'flour, peanuts' }).reasons.join(' ')).toContain('Label lists: peanuts, milk');
  });

  it('shortens very long names and reasons so the picture stays readable', () => {
    const c = shareCard(base({ name: 'X'.repeat(300), brand: 'B'.repeat(200) }));
    expect(c.name.length).toBeLessThanOrEqual(80);
    expect(c.brand.length).toBeLessThanOrEqual(50);
    expect(c.reasons.every((r) => r.length <= 120)).toBe(true);
  });
});
