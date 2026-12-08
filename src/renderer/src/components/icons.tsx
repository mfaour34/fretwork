// Small inline icons from the design. All are decorative (aria-hidden).

/** The app logo: build/icon.svg's drawing (a cream guitar on an orange tile), fixed colours. */
export function LogoIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="6.5" fill="#FF8A4C" />
      <g transform="translate(-0.8 0.8)">
        <g fill="#FFF6EC">
          <path d="M13.2 10.8 L18.4 5.6" stroke="#FFF6EC" strokeWidth="2.1" strokeLinecap="round" />
          <rect x="17" y="3.2" width="3.8" height="3.8" rx="1.3" transform="rotate(45 18.9 5.1)" />
          <circle cx="13.1" cy="10.9" r="3.5" />
          <circle cx="9.6" cy="14.4" r="4.7" />
        </g>
        <circle cx="11.2" cy="12.8" r="1.55" fill="#3D2C20" />
        <path d="M7.4 14.6 L9.4 16.6" stroke="#3D2C20" strokeWidth="1.1" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function BackIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4l13 8-13 8z" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      aria-hidden="true"
    >
      <path d="M5 12l5 5L20 7" />
    </svg>
  );
}

/** Setup step 1: the amp card. */
export function AmpIcon() {
  return (
    <svg
      width="56"
      height="56"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--color-brand)"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2" y="5" width="20" height="15" rx="2" />
      <circle cx="12" cy="13" r="4.5" />
      <path d="M5 8h2M17 8h2" />
    </svg>
  );
}

/** Setup step 1: the microphone card. */
export function MicIcon() {
  return (
    <svg
      width="56"
      height="56"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--color-brand)"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0014 0M12 18v4M8 22h8" />
    </svg>
  );
}
