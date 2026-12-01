import { beforeEach, describe, expect, it } from 'vitest';
import { clearStore, store } from './localstorage';
import { loadFamily, loadProfile, migrateRenamedOptions, saveProfile } from '../src/storage';
import { computeVerdict } from '../src/engine/verdict';
import { computeScore } from '../src/engine/score';
import type { ProductData } from '../src/types';

const cola: ProductData = { name: 'Cola', allergens: [], traces: [], labels: [], ingredientLangs: ['en'], ingredientsText: 'carbonated water, sugar, caffeine', nutriments: { sugars: 10.6 }, nutriscoreGrade: 'e', source: 'openfoodfacts' };
const rumCake: ProductData = { name: 'Rum cake', allergens: [], traces: [], labels: [], ingredientLangs: ['en'], ingredientsText: 'flour, sugar, rum', source: 'openfoodfacts' };

beforeEach(clearStore);

describe('profiles saved before "Diabetes" and "Pregnancy" were renamed', () => {
  const OLD = { allergies: ['milk'], rules: ['halal', 'pregnancy'], watch: ['diabetes', 'low-salt', 'no-palm-oil'], goal: 'lose-weight', skin: ['fragrance'], avoidCustom: ['msg'] };

  it('are read with the new names and lose no other setting', () => {
    store['safescan.profile.v1'] = JSON.stringify(OLD);
    expect(loadProfile()).toEqual({ allergies: ['milk'], rules: ['halal', 'alcohol-caffeine'], watch: ['sugar-strict', 'low-salt', 'no-palm-oil'], goal: 'lose-weight', skin: ['fragrance'], avoidCustom: ['msg'] });
  });

  it('keep doing exactly what they did: sugar is still watched, alcohol still flagged, caffeine still warned', () => {
    store['safescan.profile.v1'] = JSON.stringify({ allergies: [], rules: ['pregnancy'], watch: ['diabetes'], goal: 'none' });
    const p = loadProfile();
    const sugar = computeVerdict(cola, p);
    expect(sugar.level).toBe('caution');
    expect(sugar.reasons.join(' ')).toContain('High in sugar');
    expect(sugar.warnings.join(' ')).toContain('caffeine');
    expect(computeVerdict(rumCake, p).level).toBe('not-safe');
    expect(computeScore(cola, p)!.value).toBeLessThan(computeScore(cola, { allergies: [], rules: [], watch: [], goal: 'none' })!.value);
  });

  it('family members are migrated too', () => {
    store['safescan.family.v1'] = JSON.stringify([{ id: 'm1', name: 'Dad', kind: 'person', profile: { allergies: [], rules: [], watch: ['diabetes'], goal: 'none' } }, { id: 'm2', name: 'Mum', kind: 'person', profile: { allergies: [], rules: ['pregnancy', 'vegan'], watch: [], goal: 'none' } }]);
    const [dad, mum] = loadFamily();
    expect(dad.profile.watch).toEqual(['sugar-strict']);
    expect(mum.profile.rules).toEqual(['alcohol-caffeine', 'vegan']);
  });

  it('are rewritten on start, so the old names are gone from the device', () => {
    store['safescan.profile.v1'] = JSON.stringify(OLD);
    store['safescan.family.v1'] = JSON.stringify([{ id: 'm1', name: 'Dad', kind: 'person', profile: { allergies: [], rules: ['pregnancy'], watch: ['diabetes'], goal: 'none' } }]);
    migrateRenamedOptions();
    const raw = store['safescan.profile.v1'] + store['safescan.family.v1'];
    expect(raw).not.toMatch(/"diabetes"|"pregnancy"/);
    expect(raw).toContain('"sugar-strict"');
    expect(raw).toContain('"alcohol-caffeine"');
    expect(JSON.parse(store['safescan.family.v1'])[0].name).toBe('Dad');
  });

  it('migrating twice changes nothing, and a profile with both old and new names has no duplicate', () => {
    store['safescan.profile.v1'] = JSON.stringify({ allergies: [], rules: ['pregnancy', 'alcohol-caffeine'], watch: ['sugar-strict', 'diabetes'], goal: 'none' });
    migrateRenamedOptions();
    const once = store['safescan.profile.v1'];
    migrateRenamedOptions();
    expect(store['safescan.profile.v1']).toBe(once);
    expect(loadProfile().rules).toEqual(['alcohol-caffeine']);
    expect(loadProfile().watch).toEqual(['sugar-strict']);
  });

  it('a profile that never used them is left untouched', () => {
    saveProfile({ allergies: ['egg'], rules: ['vegan'], watch: ['low-salt'], goal: 'none', skin: [], avoidCustom: [] });
    const before = store['safescan.profile.v1'];
    migrateRenamedOptions();
    expect(store['safescan.profile.v1']).toBe(before);
  });
});

describe('the renamed options do not call the user pregnant or diabetic', () => {
  it('reasons speak of the choice, not a condition', () => {
    const p = { allergies: [], rules: ['alcohol-caffeine'], watch: ['sugar-strict'], goal: 'none' as const };
    const text = [computeVerdict(cola, p), computeVerdict(rumCake, p)].flatMap((v) => [...v.reasons, ...v.warnings]).join(' ').toLowerCase();
    expect(text).not.toMatch(/diabet|while pregnant|you are pregnant/);
    expect(text).toContain('you chose to avoid alcohol');
    expect(text).toContain('your close watch on sugar');
  });
});
