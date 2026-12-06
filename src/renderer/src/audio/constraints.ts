// getUserMedia constraints for a guitar input, and the check that they took effect. Pure.

/** voiceIsolation is newer than TypeScript's DOM types. */
export type AudioConstraints = MediaTrackConstraints & { voiceIsolation?: boolean };

/**
 * Speech processing off, mono (plan 4.1 and spike 1: both inputs send the same signal on
 * both channels, and Chrome honoured all of these on the LT25 and a webcam mic).
 */
export function guitarConstraints(deviceId: string): AudioConstraints {
  return {
    deviceId: { exact: deviceId },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    voiceIsolation: false,
    channelCount: { ideal: 1 },
  };
}

const PROCESSING: [key: string, name: string][] = [
  ['echoCancellation', 'echo cancellation'],
  ['noiseSuppression', 'noise suppression'],
  ['autoGainControl', 'automatic gain'],
  ['voiceIsolation', 'voice isolation'],
];

/**
 * Speech processing that getSettings() says is still on. Chrome may report echo
 * cancellation as a string ("remote-only", "all"), so anything but false or missing counts.
 */
export function processingStillOn(settings: Record<string, unknown>): string[] {
  return PROCESSING.filter(([key]) => settings[key] !== undefined && settings[key] !== false).map(
    ([, name]) => name,
  );
}
