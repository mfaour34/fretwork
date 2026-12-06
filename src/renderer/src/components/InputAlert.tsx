import { useState } from 'react';
import { SETUP_MIC_HREF, hrefFor } from '../app/routes';
import { inputManager } from '../audio/input-manager';
import { alertText } from '../audio/status';
import { useInputStatus } from '../audio/useInput';

/**
 * One line under the top bar when the input is unplugged, missing or blocked. When the
 * amp goes away, listening pauses and this offers the microphone.
 */
export function InputAlert() {
  const status = useInputStatus();
  const [busy, setBusy] = useState(false);
  const text = alertText(status);
  if (!text || status.trying) return null;

  const offerMic = status.kind === 'usb-amp' && status.phase !== 'blocked';
  const useMic = () => {
    setBusy(true);
    void inputManager
      .useMic()
      .then((switched) => {
        if (!switched) window.location.hash = SETUP_MIC_HREF;
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="input-alert" role="status" data-testid="input-alert">
      <span className="input-alert__icon" aria-hidden="true">
        !
      </span>
      <span className="input-alert__text">{text}</span>
      {offerMic && (
        <button type="button" className="input-alert__button" onClick={useMic} disabled={busy}>
          Use the microphone
        </button>
      )}
      <a href={hrefFor('setup')} className="input-alert__link">
        Open Setup
      </a>
    </div>
  );
}
