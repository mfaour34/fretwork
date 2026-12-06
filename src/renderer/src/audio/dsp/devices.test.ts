import { describe, expect, it } from 'vitest';
import {
  findSavedDevice,
  friendlyName,
  guessRole,
  inputCandidates,
  isWindowsAlias,
  pickStrummedInput,
} from './devices';

const LT25 = 'Internal AUX Jack (Mustang LT 25) (1ed8:0037)';
const BRIO = 'Speakerphone (Brio 300) (046d:0942)';

describe('devices', () => {
  it('guesses the role from the name', () => {
    expect(guessRole(LT25)).toBe('usb-amp');
    expect(guessRole('Fender Tone Master')).toBe('usb-amp');
    expect(guessRole(BRIO)).toBe('mic');
    expect(guessRole('Microphone Array (Realtek(R) Audio)')).toBe('mic');
    expect(guessRole('Headset Microphone (Jabra)')).toBe('mic');
    expect(guessRole('Steam Streaming Microphone')).toBe('other');
    expect(guessRole('CABLE Output (VB-Audio Virtual Cable)')).toBe('other');
  });

  it('skips the Windows default and communications aliases and lists amps first', () => {
    const list = inputCandidates([
      { deviceId: 'default', label: 'Default - Speakerphone (Brio 300)', kind: 'audioinput' },
      { deviceId: 'communications', label: 'Communications - Brio', kind: 'audioinput' },
      { deviceId: 'brio', label: BRIO, kind: 'audioinput' },
      { deviceId: 'out', label: 'Speakers (Realtek)', kind: 'audiooutput' },
      { deviceId: 'lt25', label: LT25, kind: 'audioinput' },
      { deviceId: 'steam', label: 'Steam Streaming Microphone', kind: 'audioinput' },
    ]);
    expect(list.map((c) => [c.deviceId, c.role])).toEqual([
      ['lt25', 'usb-amp'],
      ['brio', 'mic'],
      ['steam', 'other'],
    ]);
    expect(isWindowsAlias('default')).toBe(true);
    expect(isWindowsAlias('lt25')).toBe(false);
  });

  it('gives short names', () => {
    expect(friendlyName(LT25)).toBe('Mustang LT25 (USB)');
    expect(friendlyName(BRIO)).toBe('Speakerphone (Brio 300)');
    expect(friendlyName('')).toBe('Unnamed input');
  });

  it('finds a saved input by id, or by name when Windows gave it a new id', () => {
    const now = [
      { deviceId: 'new-id', label: LT25 },
      { deviceId: 'brio', label: BRIO },
    ];
    expect(findSavedDevice({ deviceId: 'brio', label: 'old name' }, now)?.deviceId).toBe('brio');
    expect(findSavedDevice({ deviceId: 'old-id', label: LT25 }, now)?.deviceId).toBe('new-id');
    expect(findSavedDevice({ deviceId: 'gone', label: 'Gone' }, now)).toBeNull();
  });

  describe('just strum', () => {
    const amp = { deviceId: 'lt25', label: LT25, floorDb: -93, playDb: -45, clarity: 0.99 };
    const mic = { deviceId: 'brio', label: BRIO, floorDb: -52, playDb: -26, clarity: 0.93 };

    it('picks the input that rose most above its own floor', () => {
      expect(pickStrummedInput([mic, amp])?.deviceId).toBe('lt25');
      expect(pickStrummedInput([mic, { ...amp, label: 'USB input' }])?.deviceId).toBe('lt25');
    });

    it('prefers a Mustang or Fender name when the rises are close', () => {
      const loudMic = { ...mic, floorDb: -70, playDb: -26 }; // rises 44 dB
      const quietAmp = { ...amp, floorDb: -80, playDb: -42 }; // rises 38 dB
      expect(pickStrummedInput([loudMic, quietAmp])?.deviceId).toBe('lt25');
      expect(pickStrummedInput([loudMic, { ...quietAmp, label: 'USB input' }])?.deviceId).toBe(
        'brio',
      );
    });

    it('picks nothing when no input heard a strum', () => {
      expect(
        pickStrummedInput([
          { ...mic, playDb: -48 },
          { ...amp, playDb: -88 },
        ]),
      ).toBeNull();
      expect(pickStrummedInput([])).toBeNull();
    });
  });
});
