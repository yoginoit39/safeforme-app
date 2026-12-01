import { vi } from 'vitest';

/** A stand-in for the phone's storage. Like the real thing, stored keys are the object's own properties. */
export const store: Record<string, string> = Object.create({
  getItem(k: string) { return Object.prototype.hasOwnProperty.call(this, k) ? (this as Record<string, string>)[k] : null; },
  setItem(k: string, v: string) { (this as Record<string, string>)[k] = v; },
  removeItem(k: string) { delete (this as Record<string, string>)[k]; },
});
vi.stubGlobal('localStorage', store);
export const clearStore = () => Object.keys(store).forEach((k) => delete store[k]);
