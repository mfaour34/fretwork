// Input setup, 3 steps (Setup.dc.html, plan M2):
// 1. choose the amp or a microphone, or "just strum"
// 2. level and problems (only problems are shown)
// 3. latency calibration on 8 clicks, then save the input for this PC

import { useEffect, useRef, useState } from 'react';
import { hashParams, hrefFor } from '../app/routes';
import type { InputCandidate, InputKind } from '../audio/dsp/devices';
import { inputManager } from '../audio/input-manager';
import { BackLink } from '../components/BackLink';
import { Calibrate } from './setup/Calibrate';
import { ChooseInput } from './setup/ChooseInput';
import { LevelCheck, type Output } from './setup/LevelCheck';

type Step = 1 | 2 | 3;

interface Chosen {
  device: InputCandidate;
  kind: InputKind;
  all: InputCandidate[];
}

export function SetupScreen() {
  const [step, setStep] = useState<Step>(1);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [output, setOutput] = useState<Output>(
    () => inputManager.savedProfile?.output ?? 'headphones',
  );
  const [noiseFloorDb, setNoiseFloorDb] = useState<number | null>(null);
  const [startWithMic] = useState(() => hashParams(window.location.hash).get('input') === 'mic');
  const saved = useRef(false);

  // Leaving Setup without saving goes back to the input saved on this PC.
  useEffect(
    () => () => {
      if (!saved.current) void inputManager.stopTrying();
    },
    [],
  );

  const switchTo = (device: InputCandidate) => {
    if (!chosen) return;
    const kind: InputKind = device.role === 'usb-amp' ? 'usb-amp' : 'mic';
    setChosen({ ...chosen, device, kind });
    void inputManager.tryInput(device, kind);
  };

  const useMic = () => {
    void inputManager.listInputs().then(async (all) => {
      const mic = all.find((c) => c.role === 'mic') ?? all.find((c) => c.role !== 'usb-amp');
      if (!mic) return;
      setChosen({ device: mic, kind: 'mic', all });
      setStep(2);
      await inputManager.tryInput(mic, 'mic');
    });
  };

  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="home">Home</BackLink>
          <span className="step-dots" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((n) => (
              <span key={n} data-on={n <= step} />
            ))}
          </span>
        </div>

        {step === 1 || !chosen ? (
          <ChooseInput
            startWithMic={startWithMic}
            onChosen={(device, kind, all) => {
              setChosen({ device, kind, all });
              setStep(2);
            }}
          />
        ) : step === 2 ? (
          <LevelCheck
            device={chosen.device}
            kind={chosen.kind}
            candidates={chosen.all}
            output={chosen.kind === 'mic' ? output : 'headphones'}
            onOutput={setOutput}
            onSwitch={switchTo}
            onUseMic={useMic}
            onNext={(floor) => {
              setNoiseFloorDb(floor);
              setStep(3);
            }}
          />
        ) : (
          <Calibrate
            device={chosen.device}
            kind={chosen.kind}
            output={chosen.kind === 'mic' ? output : 'headphones'}
            noiseFloorDb={noiseFloorDb}
            onSaved={() => {
              saved.current = true;
              window.location.hash = hrefFor('home');
            }}
          />
        )}
      </div>
    </div>
  );
}
