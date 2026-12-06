/** Plain steps for when Windows has the amp's input switched off (spike 1 found it disabled). */
export function AmpHelp({
  onCheckAgain,
  onUseMic,
  busy,
}: {
  onCheckAgain: () => void;
  onUseMic: () => void;
  busy: boolean;
}) {
  return (
    <section className="setup-help" aria-labelledby="amp-help-title" data-testid="amp-help">
      <h2 id="amp-help-title">We can&apos;t find the amp</h2>
      <p>Windows may have the amp&apos;s input switched off. To switch it on:</p>
      <ol>
        <li>Switch the amp on and plug its USB cable into this computer.</li>
        <li>
          Open Windows <b>Settings</b> (press the Windows key and I together), then <b>System</b>,
          then <b>Sound</b>.
        </li>
        <li>
          Scroll down and choose <b>All sound devices</b>.
        </li>
        <li>
          Under <b>Input devices</b>, choose <b>Internal AUX Jack (Mustang LT 25)</b>.
        </li>
        <li>
          If you see an <b>Allow</b> button, press it. The amp is now switched on for Windows.
        </li>
        <li>Come back here and press &quot;Check again&quot;.</li>
      </ol>
      <p className="setup-help__note">
        If the amp isn&apos;t in the list at all, try another USB port or cable.
      </p>
      <div className="setup-actions">
        <button type="button" className="text-button" onClick={onUseMic} disabled={busy}>
          Use a microphone instead
        </button>
        <button type="button" className="primary-button" onClick={onCheckAgain} disabled={busy}>
          Check again
        </button>
      </div>
    </section>
  );
}
