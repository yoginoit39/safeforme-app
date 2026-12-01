import { describe, expect, it } from 'vitest';
import { labelFromText } from '../src/data/ocr';
import { PhotoError } from '../src/data/gemini';
import { computeVerdict } from '../src/engine/verdict';
import { computeBeautyVerdict } from '../src/engine/beauty';
import { computePetVerdict } from '../src/engine/pets';
import { computeSupplementVerdict } from '../src/engine/supplements';
import { parseIngredients } from '../src/ingredients';
import type { Profile } from '../src/types';

const who = (extra: Partial<Profile>): Profile => ({ allergies: [], rules: [], watch: [], goal: 'none', ...extra });

// Text as a phone's reader returns it: one printed line per line, with everything else on the pack around it.
const COOKIES = `CHOCO CHIP COOKIES
NET WT 12 OZ (340g)
INGREDIENTS: ENRICHED WHEAT FLOUR (WHEAT
FLOUR, NIACIN, REDUCED IRON), SUGAR, SEMI-
SWEET CHOCOLATE (SUGAR, COCOA BUTTER, SOY
LECITHIN), PALM OIL, EGGS, SALT, NATURAL FLAVOR.
CONTAINS: WHEAT, SOY, EGG.
MAY CONTAIN PEANUTS AND TREE NUTS.
DISTRIBUTED BY ACME FOODS, INC.
SPRINGFIELD, IL 62701
Nutrition Facts
Serving size 2 cookies (30g)
Calories 150`;

describe('a label read on the phone becomes a product the normal checks run on', () => {
  it('takes the ingredient list and leaves out the rest of the pack', () => {
    const p = labelFromText(COOKIES);
    expect(p.source).toBe('photo');
    expect(p.readBy).toBe('device');
    expect(p.kind).toBe('food');
    expect(p.ingredientsText).toMatch(/^ENRICHED WHEAT FLOUR \(WHEAT FLOUR, NIACIN, REDUCED IRON\), SUGAR, SEMI-SWEET CHOCOLATE/);
    expect(p.ingredientsText).not.toMatch(/DISTRIBUTED|SPRINGFIELD|Nutrition|Calories|NET WT|CHOCO CHIP/);
    // No nutrition numbers are read, so nothing can be scored from a guess.
    expect(p.nutriments).toBeUndefined();
  });

  it('keeps "Contains" and "May contain": the lines that matter most for allergies', () => {
    const p = labelFromText(COOKIES);
    expect(p.ingredientsText).toContain('CONTAINS: WHEAT, SOY, EGG');
    expect(p.ingredientsText).toContain('MAY CONTAIN PEANUTS');
  });

  it('feeds the existing ingredient parser', () => {
    const list = parseIngredients(labelFromText(COOKIES).ingredientsText!);
    expect(list.items.length).toBeGreaterThanOrEqual(6);
    expect(list.items.join(' | ').toLowerCase()).toContain('palm oil');
  });

  it('is checked like any other product: allergens and diet rules are flagged from the words', () => {
    const p = labelFromText(COOKIES);
    expect(computeVerdict(p, who({ allergies: ['egg'] })).level).toBe('not-safe');
    expect(computeVerdict(p, who({ allergies: ['soy'] })).level).toBe('not-safe');
    expect(computeVerdict(p, who({ rules: ['vegan'] })).level).toBe('not-safe');
    expect(computeVerdict(p, who({ allergies: ['peanuts'] })).level).not.toBe('safe'); // "may contain peanuts"
  });

  it('never promises safe: a clean allergy result says it was read by the phone and to check the pack', () => {
    const v = computeVerdict(labelFromText('Ingredients: water, apple juice concentrate, citric acid, vitamin C.'), who({ allergies: ['milk'] }));
    expect(v.level).toBe('safe');
    expect(v.warnings.join(' ')).toContain('this phone’s text reader');
    expect(v.warnings.join(' ')).toContain('Check the words on the pack');
    expect([...v.reasons, ...v.warnings].join(' ').toLowerCase()).not.toMatch(/\bis safe\b|safe for you/);
  });

  it('reads a capital I seen as l or 1, and a missing colon', () => {
    expect(labelFromText('lNGREDIENTS: oats, honey, almonds').ingredientsText).toBe('oats, honey, almonds');
    expect(labelFromText('1ngredients oats, honey, almonds').ingredientsText).toBe('oats, honey, almonds');
  });

  it('uses the real list when the word appears earlier in a slogan', () => {
    const p = labelFromText('Made with simple ingredients\nyou can trust\nINGREDIENTS: Tomatoes, onion, olive oil, basil, salt.\nRefrigerate after opening.');
    expect(p.ingredientsText).toBe('Tomatoes, onion, olive oil, basil, salt.');
  });

  it('tells cosmetics, pet food and supplements apart from food', () => {
    const cream = labelFromText('NIGHT CREAM\nIngredients: Aqua, Glycerin, Cetearyl Alcohol, Parfum, Limonene, Phenoxyethanol.\nMade in France');
    expect(cream.kind).toBe('beauty');
    expect(computeBeautyVerdict(cream, who({ skin: ['fragrance'] })).level).toBe('not-safe');

    const kibble = labelFromText('Complete and balanced food for adult dogs\nIngredients: Chicken, rice, onion powder, peas.\nGuaranteed Analysis: Crude Protein (min) 24%');
    expect(kibble.kind).toBe('petfood');
    expect(kibble.categories).toEqual(['dog-food']);
    expect(computePetVerdict(kibble, 'dog').level).toBe('not-safe'); // onion

    const pills = labelFromText('Dietary Supplement\nSupplement Facts\nServing Size 1 capsule\nOther ingredients: gelatin, rice flour, magnesium stearate.\nDistributed by Acme');
    expect(pills.kind).toBe('supplement');
    expect(pills.ingredientsText).toBe('gelatin, rice flour, magnesium stearate.');
    // No amounts are read from a photo on the phone, so the supplement check must cope without them.
    expect(() => computeSupplementVerdict(pills, who({ rules: ['vegetarian'] }), 'adult')).not.toThrow();
  });

  it('asks for another photo rather than guess when there is no ingredient list', () => {
    for (const text of ['', 'BEST BEFORE 12/2027\nLOT 4471', 'Nutrition Facts\nCalories 150\nTotal Fat 7g', 'Ingredients:', 'Ingredients: \nNutrition Facts']) {
      expect(() => labelFromText(text), text).toThrow(PhotoError);
    }
  });
});
