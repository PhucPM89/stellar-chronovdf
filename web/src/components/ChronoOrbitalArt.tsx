"use client";

export function ChronoOrbitalArt() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const ang = (i * Math.PI * 2) / 60;
    const major = i % 5 === 0;
    const r1 = 230;
    const r2 = major ? 252 : 240;
    return {
      x1: 1190 + r1 * Math.cos(ang),
      y1: 390 + r1 * Math.sin(ang),
      x2: 1190 + r2 * Math.cos(ang),
      y2: 390 + r2 * Math.sin(ang),
      major,
    };
  });

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      <svg
        viewBox="0 0 1600 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full opacity-90"
      >
        <defs>
          <radialGradient id="chrono-blue" cx="74%" cy="42%" r="48%">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.22" />
            <stop offset="50%" stopColor="#0f172a" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#050811" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="chrono-mint" cx="74%" cy="42%" r="25%">
            <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#050811" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="1600" height="900" fill="url(#chrono-blue)" />
        <rect width="1600" height="900" fill="url(#chrono-mint)" />

        {/* Orbital quantum clock rings */}
        <circle cx="1190" cy="390" r="230" stroke="rgba(96,165,250,0.22)" strokeWidth="1.2" />
        <circle cx="1190" cy="390" r="175" stroke="rgba(45,212,191,0.22)" strokeWidth="1" />
        <circle
          cx="1190"
          cy="390"
          r="340"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
          strokeDasharray="3 10"
        />
        <circle cx="1190" cy="390" r="470" stroke="rgba(255,255,255,0.035)" strokeWidth="1" />

        {/* 60 Precision Wall-Clock Ticks */}
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? "rgba(45,212,191,0.55)" : "rgba(96,165,250,0.22)"}
            strokeWidth={t.major ? "1.8" : "1"}
          />
        ))}

        {/* Crystal BN254 Hourglass */}
        <polygon
          points="1095,270 1285,270 1190,390"
          fill="rgba(59,130,246,0.08)"
          stroke="rgba(96,165,250,0.45)"
          strokeWidth="1.4"
        />
        <polygon
          points="1095,510 1285,510 1190,390"
          fill="rgba(45,212,191,0.09)"
          stroke="rgba(45,212,191,0.50)"
          strokeWidth="1.4"
        />
        <circle cx="1190" cy="390" r="7" fill="#e0fffa" />
      </svg>
    </div>
  );
}
