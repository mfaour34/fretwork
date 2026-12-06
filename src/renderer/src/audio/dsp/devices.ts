// Input devices: which ones to offer, what each one probably is, and which one the
// "just strum" auto-detect picks. Pure: works on plain { deviceId, label } records.

import type { InputProfile } from '../../../../shared/model';

export type InputKind = InputProfile['kind'];
/** 'other' = something that is neither (a virtual cable, a streaming driver). */
export type InputRole = InputKind | 'other';

export interface DeviceRecord {
  deviceId: string;
  label: string;
  kind: string;
}

export interface InputCandidate {
  deviceId: string;
  label: string;
  role: InputRole;
}

/** Windows lists the default and communications devices twice, under these ids. */
export function isWindowsAlias(deviceId: string): boolean {
  return deviceId === 'default' || deviceId === 'communications';
}

/**
 * A guess from the device name. The LT25 shows up in Windows as
 * "Internal AUX Jack (Mustang LT 25)" (spike 1).
 */
export function guessRole(label: string): InputRole {
  const l = label.toLowerCase();
  if (/mustang|fender|\blt ?-?25\b/.test(l)) return 'usb-amp';
  if (/usb audio codec/.test(l)) return 'usb-amp';
  if (/steam streaming|virtual|voicemeeter|cable output|stereo mix|what u hear/.test(l))
    return 'other';
  if (/microphone|\bmic\b|array|realtek|headset|speakerphone|webcam|camera|brio|input/.test(l))
    return 'mic';
  return 'other';
}

/** Amp-like names: preferred by auto-detect. */
export function hasAmpName(label: string): boolean {
  return /mustang|fender/i.test(label);
}

const ROLE_ORDER: Record<InputRole, number> = { 'usb-amp': 0, mic: 1, other: 2 };

/** Audio inputs worth offering, amps first, without the Windows aliases. */
export function inputCandidates(devices: readonly DeviceRecord[]): InputCandidate[] {
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId && !isWindowsAlias(d.deviceId))
    .map((d, i) => ({ d, i, role: guessRole(d.label) }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.i - b.i)
    .map(({ d, role }) => ({ deviceId: d.deviceId, label: d.label || 'Unnamed input', role }));
}

/**
 * A short, friendly name. "Internal AUX Jack (Mustang LT 25) (1ed8:0037)" becomes
 * "Mustang LT25 (USB)"; other names lose the USB id at the end.
 */
export function friendlyName(label: string): string {
  if (/mustang/i.test(label)) {
    const model = /mustang\s*([a-z]+)\s*-?\s*(\d+)/i.exec(label);
    return model ? `Mustang ${model[1]!.toUpperCase()}${model[2]} (USB)` : 'Mustang amp (USB)';
  }
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim() || 'Unnamed input';
}

/**
 * Finds a saved input among the current devices: by id, or by name if Windows gave the
 * device a new id (for example after it was plugged into another USB port).
 */
export function findSavedDevice<T extends { deviceId: string; label: string }>(
  saved: { deviceId: string; label: string },
  available: readonly T[],
): T | null {
  return (
    available.find((d) => d.deviceId === saved.deviceId) ??
    available.find((d) => d.label !== '' && d.label === saved.label) ??
    null
  );
}

export interface ListenResult {
  deviceId: string;
  label: string;
  /** Noise floor while the player kept still, dBFS (hop RMS). */
  floorDb: number;
  /** Loudest moment while the player strummed, dBFS (hop RMS). */
  playDb: number;
  /** Best pitchy clarity heard while strumming, 0..1. */
  clarity: number;
}

/** A strum must rise this far above an input's floor to count as heard. */
export const MIN_RISE_DB = 15;

/**
 * "Just strum": the input whose signal rose most above its own noise floor, with a bonus
 * for a clear pitch and a bigger one for a Mustang or Fender name. null if no input
 * heard the strum.
 */
export function pickStrummedInput(results: readonly ListenResult[]): ListenResult | null {
  let best: ListenResult | null = null;
  let bestScore = -Infinity;
  for (const r of results) {
    const rise = r.playDb - r.floorDb;
    if (!(rise >= MIN_RISE_DB)) continue;
    const score = rise + (r.clarity >= 0.9 ? 5 : 0) + (hasAmpName(r.label) ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}
