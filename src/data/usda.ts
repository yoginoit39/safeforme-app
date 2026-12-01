import type { Nutriments, ProductData } from '../types';

/**
 * USDA FoodData Central: the US government's database of branded foods (public domain).
 * Used only when a barcode is in none of the Open Food Facts databases.
 * It needs a free api.data.gov key, supplied at build time as VITE_USDA_KEY.
 * Without one this source is simply skipped.
 */

const KEY: string = import.meta.env.VITE_USDA_KEY ?? '';
export const usdaEnabled = () => KEY.length > 0;

/** USDA nutrient numbers → our fields. Branded food values are per 100 g. */
const NUTRIENTS: Record<number, keyof Nutriments> = {
  2000: 'sugars', 1258: 'saturatedFat', 1004: 'fat', 1003: 'protein', 1079: 'fiber', 1008: 'kcal', 1005: 'carbs', 1057: 'caffeine',
};

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s(/-])\p{L}/gu, (c) => c.toUpperCase());

export function mapUsdaFood(barcode: string, f: Record<string, any>): ProductData {
  const nutriments: Nutriments = {};
  for (const n of Array.isArray(f.foodNutrients) ? f.foodNutrients : []) {
    const value = typeof n?.value === 'number' && Number.isFinite(n.value) ? n.value : undefined;
    if (value === undefined) continue;
    const field = NUTRIENTS[Number(n.nutrientId)];
    if (field) nutriments[field] = field === 'caffeine' ? value / 1000 : value; // caffeine is listed in mg
    if (Number(n.nutrientId) === 1093) nutriments.salt = (value * 2.5) / 1000; // sodium mg → salt g
  }
  const ingredients = typeof f.ingredients === 'string' && f.ingredients.trim() ? f.ingredients.trim() : undefined;
  const name = typeof f.description === 'string' && f.description.trim() ? titleCase(f.description.trim()) : 'Unnamed product';
  // Branded foods give the serving in grams or millilitres, plus the pack's own wording ("2 cookies").
  const size = typeof f.servingSize === 'number' && Number.isFinite(f.servingSize) && /^(g|grm|ml|mlt)$/i.test(String(f.servingSizeUnit ?? '').trim()) ? f.servingSize : undefined;
  const household = typeof f.householdServingFullText === 'string' && f.householdServingFullText.trim() ? f.householdServingFullText.trim().toLowerCase().slice(0, 40) : undefined;
  const brand = [f.brandName, f.brandOwner].find((b) => typeof b === 'string' && b.trim());
  return {
    barcode,
    name,
    brand: brand ? titleCase(String(brand).trim()) : undefined,
    ingredientsText: ingredients,
    allergens: [], // USDA has no allergen tags: allergens are found by reading the ingredient list
    traces: [],
    labels: [],
    nutriments: Object.keys(nutriments).length ? nutriments : undefined,
    servingGrams: size !== undefined && size > 0 && size <= 2000 ? size : undefined,
    servingText: household,
    kind: 'food',
    source: 'usda',
  };
}

/** USDA stores barcodes zero-padded to 14 digits (GTIN-14), or as printed. */
/** How the last successful request carried the key: useful when testing on a real phone. */
export let usdaKeyVia: 'header' | 'address' | null = null;

/**
 * The key normally travels in a header. A header makes the phone ask the server for permission
 * before the real request, one more step that can fail (it did once on a real iPhone, then worked).
 * USDA also accepts the key in the address, which needs no permission step, so that is the fallback.
 */
async function get(url: string, signal: AbortSignal): Promise<Response> {
  if (usdaKeyVia !== 'address') {
    try {
      const res = await fetch(url, { headers: { 'X-Api-Key': KEY }, referrerPolicy: 'no-referrer', signal });
      usdaKeyVia = 'header';
      return res;
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }
  const res = await fetch(`${url}&api_key=${encodeURIComponent(KEY)}`, { referrerPolicy: 'no-referrer', signal });
  usdaKeyVia = 'address';
  return res;
}

export async function lookupUsda(barcode: string): Promise<ProductData | null> {
  if (!usdaEnabled()) return null;
  const candidates = [...new Set([barcode.padStart(14, '0'), barcode, barcode.padStart(12, '0')])];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    for (const gtin of candidates) {
      const url = `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(`gtinUpc:${gtin}`)}&dataType=Branded&pageSize=1`;
      const res = await get(url, controller.signal);
      if (!res.ok) return null;
      const food = (await res.json())?.foods?.[0];
      if (food && String(food.gtinUpc ?? '').replace(/^0+/, '') === barcode.replace(/^0+/, '')) return mapUsdaFood(barcode, food);
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}
