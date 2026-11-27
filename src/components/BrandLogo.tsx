import React, { useId } from 'react';

interface BrandLogoProps {
  variant?: 'mark' | 'lockup';
  tone?: 'dark' | 'light';
  size?: number;
}

const OUTER_AND_CUTOUTS_PATH = [
  // Outer 4-lobe silhouette
  'M 11.5 0 H 35.4 C 41.0 0 45.6 4.6 45.6 10.2 V 19.5 C 45.6 21.2 46.9 22.5 48.6 22.5',
  'H 51.4 C 53.1 22.5 54.4 21.2 54.4 19.5 V 10.2 C 54.4 4.6 59.0 0 64.6 0',
  'H 88.5 C 94.9 0 100 5.1 100 11.5 V 35.4 C 100 41.0 95.4 45.6 89.8 45.6',
  'H 80.5 C 78.8 45.6 77.5 46.9 77.5 48.6 V 51.4 C 77.5 53.1 78.8 54.4 80.5 54.4',
  'H 89.8 C 95.4 54.4 100 59.0 100 64.6 V 88.5 C 100 94.9 94.9 100 88.5 100',
  'H 64.6 C 59.0 100 54.4 95.4 54.4 89.8 V 80.5 C 54.4 78.8 53.1 77.5 51.4 77.5',
  'H 48.6 C 46.9 77.5 45.6 78.8 45.6 80.5 V 89.8 C 45.6 95.4 41.0 100 35.4 100',
  'H 11.5 C 5.1 100 0 94.9 0 88.5 V 64.6 C 0 59.0 4.6 54.4 10.2 54.4',
  'H 19.5 C 21.2 54.4 22.5 53.1 22.5 51.4 V 48.6 C 22.5 46.9 21.2 45.6 19.5 45.6',
  'H 10.2 C 4.6 45.6 0 41.0 0 35.4 V 11.5 C 0 5.1 5.1 0 11.5 0 Z',
  // Top-left lobe white interior
  'M 11.5 4.4 C 7.6 4.4 4.4 7.6 4.4 11.5 V 35.4 C 4.4 38.6 7.0 41.2 10.2 41.2',
  'H 20.0 C 21.4 41.2 22.5 40.1 22.5 38.7 V 25.2 C 22.5 23.7 23.7 22.5 25.2 22.5',
  'H 38.7 C 40.1 22.5 41.2 21.4 41.2 20.0 V 10.2 C 41.2 7.0 38.6 4.4 35.4 4.4 Z',
  // Top-right lobe white interior
  'M 64.6 4.4 C 61.4 4.4 58.8 7.0 58.8 10.2 V 20.0 C 58.8 21.4 59.9 22.5 61.3 22.5',
  'H 74.8 C 76.3 22.5 77.5 23.7 77.5 25.2 V 38.7 C 77.5 40.1 78.6 41.2 80.0 41.2',
  'H 89.8 C 93.0 41.2 95.6 38.6 95.6 35.4 V 11.5 C 95.6 7.6 92.4 4.4 88.5 4.4 Z',
  // Bottom-left lobe white interior
  'M 10.2 58.8 C 7.0 58.8 4.4 61.4 4.4 64.6 V 88.5 C 4.4 92.4 7.6 95.6 11.5 95.6',
  'H 35.4 C 38.6 95.6 41.2 93.0 41.2 89.8 V 80.0 C 41.2 78.6 40.1 77.5 38.7 77.5',
  'H 25.2 C 23.7 77.5 22.5 76.3 22.5 74.8 V 61.3 C 22.5 59.9 21.4 58.8 20.0 58.8 Z',
  // Bottom-right lobe white interior
  'M 61.3 77.5 C 59.9 77.5 58.8 78.6 58.8 80.0 V 89.8 C 58.8 93.0 61.4 95.6 64.6 95.6',
  'H 88.5 C 92.4 95.6 95.6 92.4 95.6 88.5 V 64.6 C 95.6 61.4 93.0 58.8 89.8 58.8',
  'H 80.0 C 78.6 58.8 77.5 59.9 77.5 61.3 V 74.8 C 77.5 76.3 76.3 77.5 74.8 77.5 Z',
  // Central square interior opening
  'M 26.8 26.8 H 73.2 V 73.2 H 26.8 Z',
].join(' ');

const TL_ACCENT_PATH =
  'M 11.5 0 H 35.4 V 4.4 H 11.5 C 7.6 4.4 4.4 7.6 4.4 11.5 V 35.4 H 0 V 11.5 C 0 5.1 5.1 0 11.5 0 Z';

export function BrandMarkSVG({
  size = 34,
  tone = 'dark',
  decorative = true,
}: {
  size?: number;
  tone?: 'dark' | 'light';
  decorative?: boolean;
}) {
  const clipId = useId();
  const strokeColor = tone === 'light' ? '#FFFFFF' : '#231F1B';
  const accentColor = tone === 'light' ? '#F0B97F' : '#B4532A';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'CentricLabs logo mark'}
      className="shrink-0"
    >
      <defs>
        <clipPath id={clipId}>
          <polygon points="0,0 24,0 0,24.5" />
        </clipPath>
      </defs>

      <path d={OUTER_AND_CUTOUTS_PATH} fill={strokeColor} fillRule="evenodd" clipRule="evenodd" />

      {/* Four inner corner brackets connecting center frame to X */}
      <rect x="26.5" y="26.5" width="6.0" height="6.0" rx="1.6" fill={strokeColor} />
      <rect x="67.5" y="26.5" width="6.0" height="6.0" rx="1.6" fill={strokeColor} />
      <rect x="26.5" y="67.5" width="6.0" height="6.0" rx="1.6" fill={strokeColor} />
      <rect x="67.5" y="67.5" width="6.0" height="6.0" rx="1.6" fill={strokeColor} />

      {/* Central diagonal X */}
      <path
        d="M28.8 28.8L71.2 71.2M71.2 28.8L28.8 71.2"
        stroke={strokeColor}
        strokeWidth="4.4"
        strokeLinecap="round"
      />

      {/* Top-left 45-degree diagonal accent slice */}
      <path d={TL_ACCENT_PATH} fill={accentColor} clipPath={`url(#${clipId})`} />
    </svg>
  );
}

export function BrandLogo({ variant = 'lockup', tone = 'dark', size = 34 }: BrandLogoProps) {
  if (variant === 'mark') {
    return <BrandMarkSVG size={size} tone={tone} decorative={false} />;
  }

  const wordSize = Math.max(15, Math.round(size * 0.56));
  const subSize = Math.max(5.2, Number((size * 0.165).toFixed(1)));
  const gapPx = Math.max(8, Math.round(size * 0.25));

  return (
    <div className="inline-flex items-center select-none" style={{ gap: `${gapPx}px` }}>
      <BrandMarkSVG size={size} tone={tone} decorative />
      <div className="inline-flex flex-col leading-none min-w-0">
        <div
          className={`font-bold tracking-[-0.02em] whitespace-nowrap leading-[0.95] ${
            tone === 'light' ? 'text-white' : 'text-[#231F1B]'
          }`}
          style={{ fontFamily: 'var(--font-display)', fontSize: `${wordSize}px` }}
        >
          CentricLabs
        </div>
        <div
          className={`w-full flex items-center justify-between uppercase font-medium tracking-[0.06em] whitespace-nowrap mt-1 leading-none ${
            tone === 'light' ? 'text-stone-200' : 'text-stone-600'
          }`}
          style={{ fontSize: `${subSize}px` }}
        >
          <span>By</span>
          <span>Ngomane</span>
          <span>Investment</span>
          <span>Group</span>
        </div>
      </div>
    </div>
  );
}
