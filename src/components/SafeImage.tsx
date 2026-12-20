import { useState } from 'react';
import { ImageOff, WifiOff } from 'lucide-react';

interface SafeImageProps {
  src?: string;
  alt: string;
  className?: string;
  lowBandwidth?: boolean;
  onForceLoad?: () => void;
}

export function SafeImage({
  src,
  alt,
  className = 'w-full h-56 object-cover',
  lowBandwidth = false,
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0A1628] via-[#13284A] to-[#1D4ED8] text-white/80 p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <ImageOff className="w-6 h-6 mb-2 opacity-75" />
        <span className="text-xs max-w-[240px] opacity-90">{alt}</span>
      </div>
    );
  }

  if (lowBandwidth && !revealed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-slate-100 dark:bg-slate-800/70 border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 p-4 text-center ${className}`}
      >
        <WifiOff className="w-5 h-5" />
        <span className="text-xs">Image paused in Low-Bandwidth Mode</span>
        <button
          type="button"
          onClick={() => setRevealed(true)}
          className="px-3 py-1.5 rounded-md text-xs font-medium bg-[#0A1628] dark:bg-white text-white dark:text-[#0A1628] hover:opacity-90 transition-opacity"
        >
          Load photo
        </button>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
