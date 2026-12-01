import { Capacitor } from '@capacitor/core';
import { EMPTY_PROFILE, type ProductData, type Verdict } from './types';
import { beautyFlags, computeBeautyVerdict } from './engine/beauty';
import { explain } from './engine/explain';
import { computePetVerdict } from './engine/pets';
import { computeScore } from './engine/score';
import { computeSupplementVerdict, supplementNotes } from './engine/supplements';
import { computeVerdict } from './engine/verdict';

/**
 * A picture of a result, for sending to someone. It is built from the product alone.
 * This module is never given the profile, so a card cannot say anything about the person
 * sharing it: no allergies, no diet, no health settings, no family. It shows the general
 * check, the one anybody scanning the product with an empty profile would get.
 */

export type ShareCard = {
  name: string;
  brand: string;
  level: Verdict['level'];
  verdict: string;
  reasons: string[];
  footer: string;
};

const SOURCE: Partial<Record<ProductData['source'], string>> = {
  openfoodfacts: 'Open Food Facts', openbeautyfacts: 'Open Beauty Facts', openpetfoodfacts: 'Open Pet Food Facts',
  usda: 'USDA FoodData Central', dsld: 'NIH Dietary Supplement Label Database', photo: 'a photo of the label',
};
const VERDICT_WORDS: Record<Verdict['level'], string> = { safe: 'Nothing flagged', caution: 'Worth a look', 'not-safe': 'Flagged', unknown: 'Check the label' };
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const worst = (levels: Verdict['level'][]): Verdict['level'] =>
  levels.includes('not-safe') ? 'not-safe' : levels.includes('unknown') ? 'unknown' : levels.includes('caution') ? 'caution' : 'safe';

/** What goes on the card. Takes the product only: there is no way to pass a profile in. */
export function shareCard(p: ProductData): ShareCard {
  const kind = p.kind ?? 'food';
  let level: Verdict['level'];
  let reasons: string[] = [];
  if (kind === 'beauty') {
    const v = computeBeautyVerdict(p, EMPTY_PROFILE);
    level = v.level;
    reasons = beautyFlags(p).filter((f) => f.severity !== 'info').map((f) => `${f.name}: ${f.note}`);
    if (!reasons.length && level !== 'safe') reasons = v.reasons;
  } else if (kind === 'petfood') {
    const dog = computePetVerdict(p, 'dog');
    const cat = computePetVerdict(p, 'cat');
    level = worst([dog.level, cat.level]);
    reasons = [...new Set([...(dog.level === 'not-safe' ? dog.reasons : []), ...(cat.level === 'not-safe' ? cat.reasons : [])])];
    if (!reasons.length && level !== 'safe') reasons = dog.reasons;
  } else if (kind === 'supplement') {
    const v = computeSupplementVerdict(p, EMPTY_PROFILE, 'adult');
    level = v.level;
    reasons = level === 'safe' ? supplementNotes(p, EMPTY_PROFILE).filter((n) => n.tone === 'warn').map((n) => n.title) : v.reasons;
  } else {
    const v = computeVerdict(p, EMPTY_PROFILE);
    const score = computeScore(p, EMPTY_PROFILE);
    const insights = explain(p, EMPTY_PROFILE, v, score).insights;
    const notable = [...insights.filter((i) => i.tone === 'bad'), ...insights.filter((i) => i.tone === 'warn')];
    level = v.level !== 'safe' ? v.level : notable.length ? 'caution' : 'safe';
    reasons = v.level !== 'safe' ? v.reasons : notable.map((i) => i.title);
    // Allergens are printed on every pack: listing them says something about the product, not the sender.
    if (p.allergens.length) reasons.push(`Label lists: ${p.allergens.slice(0, 6).join(', ').replace(/-/g, ' ')}`);
  }
  if (!reasons.length) {
    reasons = [level === 'safe' ? 'A general check of the ingredient list found nothing to flag.' : 'Not enough information to check this product.'];
  }
  const source = SOURCE[p.source];
  return {
    name: cut(p.name, 80),
    brand: cut(p.brand ?? '', 50),
    level,
    verdict: VERDICT_WORDS[level],
    reasons: reasons.slice(0, 3).map((r) => cut(r, 120)),
    footer: `General check of the label, not personal advice.${source ? ` Data: ${source}.` : ''} Always read the pack.`,
  };
}

const COLORS: Record<Verdict['level'], { bg: string; ink: string }> = {
  safe: { bg: '#0f8a43', ink: '#ffffff' }, caution: { bg: '#f08a24', ink: '#ffffff' }, 'not-safe': { bg: '#dc3b26', ink: '#ffffff' }, unknown: { bg: '#ffc933', ink: '#1d1a14' },
};

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/\s+\S*$/, '')}…`;
  }
  return lines;
}

/** Draws the card. 1080 wide: sharp on a phone, small enough to send anywhere. */
export function drawCard(card: ShareCard): HTMLCanvasElement {
  const W = 1080;
  const PAD = 72;
  const sans = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif';
  const serif = '"Fraunces Variable", Fraunces, Georgia, serif';
  const canvas = document.createElement('canvas');
  const measure = canvas.getContext('2d')!;
  measure.font = `700 64px ${serif}`;
  const nameLines = wrap(measure, card.name, W - PAD * 2, 3);
  measure.font = `500 40px ${sans}`;
  const reasonLines = card.reasons.map((r) => wrap(measure, r, W - PAD * 2 - 56, 3));
  measure.font = `400 30px ${sans}`;
  const footerLines = wrap(measure, card.footer, W - PAD * 2, 3);
  const H = PAD + 70 + 60 + nameLines.length * 76 + (card.brand ? 56 : 0) + 50 + 190 + 50 + reasonLines.reduce((n, l) => n + l.length * 54 + 26, 0) + 30 + footerLines.length * 42 + PAD;

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff7e8';
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'top';
  let y = PAD;

  // The Greenlit name.
  ctx.fillStyle = '#0f8a43';
  ctx.beginPath();
  ctx.arc(PAD + 32, y + 32, 32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(PAD + 17, y + 33);
  ctx.lineTo(PAD + 28, y + 44);
  ctx.lineTo(PAD + 48, y + 22);
  ctx.stroke();
  ctx.fillStyle = '#1d1a14';
  ctx.font = `700 52px ${serif}`;
  ctx.fillText('Greenlit', PAD + 84, y + 2);
  y += 70 + 60;

  ctx.font = `700 64px ${serif}`;
  for (const line of nameLines) {
    ctx.fillText(line, PAD, y);
    y += 76;
  }
  if (card.brand) {
    ctx.fillStyle = '#6e675a';
    ctx.font = `500 38px ${sans}`;
    ctx.fillText(card.brand, PAD, y + 6);
    y += 56;
  }
  y += 50;

  // The verdict.
  const color = COLORS[card.level];
  ctx.fillStyle = color.bg;
  ctx.beginPath();
  ctx.roundRect(PAD, y, W - PAD * 2, 190, 48);
  ctx.fill();
  ctx.fillStyle = color.ink;
  ctx.font = `700 76px ${serif}`;
  ctx.fillText(card.verdict, PAD + 48, y + 52);
  y += 190 + 50;

  ctx.font = `500 40px ${sans}`;
  for (const lines of reasonLines) {
    ctx.fillStyle = color.bg;
    ctx.beginPath();
    ctx.arc(PAD + 14, y + 24, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1d1a14';
    for (const line of lines) {
      ctx.fillText(line, PAD + 56, y);
      y += 54;
    }
    y += 26;
  }
  y += 30;

  ctx.fillStyle = '#6e675a';
  ctx.font = `400 30px ${sans}`;
  for (const line of footerLines) {
    ctx.fillText(line, PAD, y);
    y += 42;
  }
  return canvas;
}

export type ShareOutcome = 'shared' | 'saved' | 'cancelled';

/** Makes the card and hands it to the phone's share sheet, or saves it where there isn't one. */
export async function shareResult(p: ProductData): Promise<ShareOutcome> {
  await document.fonts?.ready;
  const canvas = drawCard(shareCard(p));
  const fileName = 'greenlit-result.png';
  const text = `${p.name}: checked with Greenlit`;

  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const saved = await Filesystem.writeFile({ path: fileName, data: canvas.toDataURL('image/png').split(',')[1], directory: Directory.Cache });
    try {
      await Share.share({ title: text, files: [saved.uri] });
      return 'shared';
    } catch {
      return 'cancelled'; // the share sheet was closed
    }
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('image');
  const file = new File([blob], fileName, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: text });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      // fall through to saving the picture
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'saved';
}
