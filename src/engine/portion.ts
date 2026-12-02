import type { ProductData } from '../types';
import { fmt } from './score';

/**
 * Amounts as people meet them: in the serving the pack names, in teaspoons, and as the
 * activity that uses the same energy. Pure and deterministic: no network, no AI.
 *
 * "High" and "low" are still decided per 100 g, so two products are judged the same way.
 * This only changes how an amount is worded.
 */

export type Portion = { grams: number; label: string };

/** The serving the pack names, when the database gives a weight for it. */
export function portionOf(p: ProductData): Portion | null {
  const grams = p.servingGrams;
  if (!grams || !Number.isFinite(grams) || grams <= 0) return null;
  return { grams, label: (p.servingText ?? '').trim() || `${fmt(Math.round(grams * 10) / 10)} g` };
}

/** A per-100 g amount, as it comes out in one serving. */
export const inPortion = (per100: number, portion: Portion): number => Math.round(((per100 * portion.grams) / 100) * 10) / 10;

/** Energy in one serving, in whole kcal: nobody needs a tenth of a calorie. */
export const kcalInPortion = (per100: number, portion: Portion): number => Math.round((per100 * portion.grams) / 100);

/** A level teaspoon of sugar is about 4 g. */
export const SUGAR_PER_TEASPOON = 4;
/** Sugar holds about 4 kcal per gram. */
export const KCAL_PER_GRAM_SUGAR = 4;

/** "about 5 teaspoons": halves below three spoons, whole spoons above. */
export function teaspoons(sugarGrams: number): string {
  const exact = sugarGrams / SUGAR_PER_TEASPOON;
  if (exact < 0.75) return 'less than 1 teaspoon';
  const n = exact < 3 ? Math.round(exact * 2) / 2 : Math.round(exact);
  return `about ${fmt(n)} teaspoon${n === 1 ? '' : 's'}`;
}

/**
 * Rough energy use of a 70 kg (155 lb) adult. Walking at about 3 mph is rated 3.5 MET
 * (Compendium of Physical Activities): 3.5 × 70 kg ≈ 245 kcal an hour, so about 4 kcal a
 * minute and 80 kcal a mile. Vigorous push-ups are rated 8 MET, about 9 kcal a minute, which at
 * 25 a minute is about 0.35 kcal each. Real bodies differ a lot; this is a picture, not a target.
 */
export const KCAL_PER_MILE_WALKED = 80;
export const KCAL_PER_MINUTE_WALKED = 4;
export const KCAL_PER_PUSH_UP = 0.35;

export type Burn = { walk: string; pushUps: number };

/** What uses about this much energy. Null when the amount is too small to be worth picturing. */
export function burn(kcal: number): Burn | null {
  if (!Number.isFinite(kcal) || kcal < 20) return null;
  const miles = kcal / KCAL_PER_MILE_WALKED;
  const half = Math.round(miles * 2) / 2;
  const walk = miles < 0.75 ? `walking for ${Math.max(5, Math.round(kcal / KCAL_PER_MINUTE_WALKED / 5) * 5)} minutes` : `walking ${fmt(half)} mile${half === 1 ? '' : 's'}`;
  return { walk, pushUps: Math.max(10, Math.round(kcal / KCAL_PER_PUSH_UP / 10) * 10) };
}

/** One sentence: "That is about what walking 1 mile or doing 240 push-ups uses." Empty when too small. */
export function burnText(kcal: number): string {
  const b = burn(kcal);
  return b ? `That is about what ${b.walk} or doing ${b.pushUps} push-ups uses.` : '';
}
