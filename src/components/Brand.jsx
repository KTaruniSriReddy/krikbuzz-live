export function BrandMark({ size = 36 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="Krikbuzz cricket ball logo"
      className="brand-mark"
    >
      <defs>
        <linearGradient id="kb-ball" x1="8" y1="6" x2="40" y2="42" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ff8a5b" />
          <stop offset="1" stopColor="#ff4b3e" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="20" fill="url(#kb-ball)" />
      <path
        d="M15 7.5c-1.6 10.8 1.2 22.6 11.6 32.7"
        fill="none"
        stroke="#fff8e8"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="2.2 4.2"
      />
      <path
        d="M9.5 22.5c9.5-.6 20.6-4 28.2-12.3"
        fill="none"
        stroke="#fff8e8"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="2.2 4.2"
      />
      <path d="M31 30l3.5 3.5M34.5 26l3 3" stroke="#d6ff3f" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="25.5" cy="31.5" r="2.4" fill="#d6ff3f" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <span className="wordmark-krik">KRIK</span>
      <span className="wordmark-buzz">BUZZ</span>
      <span className="wordmark-live">LIVE</span>
    </span>
  );
}

export function Brand() {
  return (
    <a className="brand" href="#top" aria-label="Krikbuzz Live home">
      <BrandMark />
      <Wordmark />
    </a>
  );
}
