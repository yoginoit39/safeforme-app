import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ProductData, ProductKind } from '../types';
import { PhotoError, toJpegBase64 } from './gemini';

/**
 * Reading a label photo on the phone itself: Apple Vision on iOS, Google ML Kit on Android.
 * No key, no account, and the photo never leaves the device. It reads the printed words only:
 * it cannot translate, and it does not read nutrition tables. Used when no Gemini key is set.
 */

/** The store apps can read text themselves. A browser cannot, so the web build keeps asking for a key. */
export const canReadOnDevice = (): boolean => Capacitor.isNativePlatform();

const LabelText = registerPlugin<{ read(options: { base64: string }): Promise<{ text: string }> }>('LabelText');

const NOT_FOUND = () =>
  new PhotoError('No ingredient list was found in that photo. Fill the frame with the ingredients panel, hold the phone steady, and try again.', 'photo');

/** Where an ingredient list starts. Text readers often see the capital I as l or 1. */
const START = /(?:^|[\s(])(?:other\s+|inactive\s+)?[il1]ngredients?\b\s*[:;.\-–—]?\s*/gi;
/** Printed sections that follow an ingredient list. "Contains" and "May contain" are kept: they matter most. */
const STOP = /\b(?:nutrition(?:al)?\s+(?:facts|information|values)|supplement\s+facts|drug\s+facts|directions?\s*(?:for\s+use)?\s*:|suggested\s+use|how\s+to\s+use|warnings?\s*:|caution\s*:|storage\s*:|store\s+in\b|keep\s+(?:refrigerated|frozen|in\s+a\s+cool|out\s+of\s+reach)|refrigerate\s+after|best\s+(?:before|by|if\s+used)|use\s+by\b|exp(?:iry)?\.?\s*date|distributed\s+by|manufactured\s+(?:by|for|in)|produced\s+(?:by|for|in)|packed\s+(?:by|for|in)|made\s+in\b|product\s+of\b|net\s+(?:wt|weight|contents)|serving\s+size|servings?\s+per|calories\b|www\.|https?:|questions\s*\?|©|®\s*is\s+a)/i;

/** Tells which kind of product a label is from the words printed on it. */
function kindFromText(all: string, list: string): { kind: ProductKind; categories?: string[] } {
  if (/guaranteed\s+analysis|crude\s+(?:protein|fat|fib(?:er|re))|complete\s+(?:and\s+balanced|pet\s+food)|\bfor\s+(?:dogs|cats|puppies|kittens)\b/i.test(all)) {
    const cat = /\b(?:cats?|kittens?|feline)\b/i.test(all);
    const dog = /\b(?:dogs?|pupp(?:y|ies)|canine)\b/i.test(all);
    return { kind: 'petfood', categories: cat && !dog ? ['cat-food'] : dog && !cat ? ['dog-food'] : undefined };
  }
  if (/supplement\s+facts|dietary\s+supplement/i.test(all)) return { kind: 'supplement' };
  if (/\baqua\b|\bparfum\b|\bdimethicone\b|\bphenoxyethanol\b|\bsodium\s+laure?th\s+sulfate\b|\bcetearyl\s+alcohol\b|\btocopheryl\s+acetate\b/i.test(list)) return { kind: 'beauty' };
  return { kind: 'food' };
}

/**
 * Turns the words read off a label into a product the normal checks can run on.
 * Throws a PhotoError when no ingredient list can be found: a guess would be worse than asking again.
 */
export function labelFromText(text: string): ProductData {
  const all = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
  // "Ingredients" can also appear in a slogan. The real list is the one printed with a colon;
  // failing that, the last one on the pack that is followed by something list-like.
  let list = '';
  let fromColon = false;
  for (const m of all.matchAll(START)) {
    let rest = all.slice(m.index + m[0].length);
    const stop = STOP.exec(rest);
    if (stop) rest = rest.slice(0, stop.index);
    rest = rest
      .replace(/-\n(?=\p{L})/gu, '-') // a word broken across two lines at its hyphen
      .replace(/\n+/g, ' ')
      .replace(/\s+([,.;:)])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, 2500);
    const words = rest.split(/\s+/).filter(Boolean).length;
    if (rest.length < 12 || !(rest.includes(',') || words >= 3)) continue;
    const colon = /[:;]\s*$/.test(m[0]);
    if (fromColon && !colon) continue;
    if (colon && fromColon) continue; // the first list printed with a colon wins
    list = rest;
    fromColon = colon;
  }
  if (!list) throw NOT_FOUND();
  const { kind, categories } = kindFromText(all, list);
  return {
    name: 'Label photo',
    ingredientsText: list,
    ingredientsShown: list,
    // No allergen tags: allergens are found by reading the list, the "Contains" line included.
    allergens: [],
    traces: [],
    labels: [],
    kind,
    categories,
    readBy: 'device',
    source: 'photo',
  };
}

/** Reads a label photo on the phone and returns it as a product. Store apps only. */
export async function readLabelOnDevice(file: File): Promise<ProductData> {
  // Small print needs more pixels than a quick upload does.
  const base64 = await toJpegBase64(file, 2400);
  const unreadable = () => new PhotoError('This phone couldn’t read that photo. Retake it closer, flat, and in good light.', 'photo');
  let text = '';
  try {
    if (Capacitor.getPlatform() === 'ios') {
      text = (await LabelText.read({ base64 })).text;
    } else {
      // ML Kit reads from a file, so the photo is written to the app's private cache and removed again.
      const [{ Filesystem, Directory }, { TextRecognition }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor-mlkit/text-recognition')]);
      const path = 'greenlit-label.jpg';
      const saved = await Filesystem.writeFile({ path, data: base64, directory: Directory.Cache });
      try {
        text = (await TextRecognition.processImage({ path: saved.uri })).text;
      } finally {
        void Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
      }
    }
  } catch {
    throw unreadable();
  }
  if (!text.trim()) throw unreadable();
  return labelFromText(text);
}
