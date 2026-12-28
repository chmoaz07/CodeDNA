/**
 * src/components/BrandLogo.jsx
 * Crisp geometric SVG double-helix brand mark for dark UI and light A4 printouts.
 */

const ICON_SIZES = {
  sm: 22,
  md: 28,
  lg: 34,
};

const TEXT_SIZES = {
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-lg',
};

export default function BrandLogo({
  size = 'md',
  showWordmark = true,
  showVersion = false,
  variant = 'dark',
  className = '',
}) {
  const px = ICON_SIZES[size] || ICON_SIZES.md;
  const textSize = TEXT_SIZES[size] || TEXT_SIZES.md;
  const isLight = variant === 'light';

  const strandPrimary = isLight ? '#4f46e5' : '#6366f1';
  const strandSecondary = isLight ? '#0f172a' : '#38bdf8';
  const rungStroke = isLight ? '#64748b' : '#a1a1aa';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="7"
          fill={isLight ? '#f8fafc' : '#111114'}
          stroke={isLight ? '#cbd5e1' : '#27272a'}
          strokeWidth="1.25"
        />
        {/* Base-pair rungs */}
        <line x1="9.5" y1="8" x2="18.5" y2="8" stroke={rungStroke} strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
        <line x1="11" y1="14" x2="17" y2="14" stroke={rungStroke} strokeWidth="1.4" strokeLinecap="round" opacity="0.9" />
        <line x1="9.5" y1="20" x2="18.5" y2="20" stroke={rungStroke} strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
        {/* Helical strands */}
        <path
          d="M8.5 6C8.5 10.5 19.5 11.5 19.5 16C19.5 19.5 13 20.5 8.5 22"
          stroke={strandPrimary}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M19.5 6C19.5 10.5 8.5 11.5 8.5 16C8.5 19.5 15 20.5 19.5 22"
          stroke={strandSecondary}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="8.5" cy="6" r="1.4" fill={strandPrimary} />
        <circle cx="19.5" cy="22" r="1.4" fill={strandSecondary} />
      </svg>

      {showWordmark && (
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`font-semibold tracking-tight leading-none ${textSize} ${
              isLight ? 'text-slate-900' : 'text-[#fafafa]'
            }`}
          >
            Code<span className={isLight ? 'text-indigo-600' : 'text-[#6366f1]'}>DNA</span>
          </span>
          {showVersion && (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-medium border leading-none ${
                isLight
                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                  : 'bg-[#18181b] text-[#a1a1aa] border-[#27272a]'
              }`}
            >
              v2.0
            </span>
          )}
        </span>
      )}
    </span>
  );
}
