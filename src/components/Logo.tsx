import { Heart } from 'lucide-react';

interface LogoProps {
  size?: 'sm' | 'md';
  light?: boolean;
}

export function Logo({ size = 'md', light = false }: LogoProps) {
  return (
    <div className={`brand brand-${size} ${light ? 'brand-light' : ''}`}>
      <span className="brand-mark" aria-hidden="true">
        <Heart size={size === 'sm' ? 17 : 20} fill="currentColor" strokeWidth={2.4} />
      </span>
      <span className="brand-text">
        <span className="brand-name">Hanging Out</span>
        {size === 'md' && <span className="brand-tag">Twitch watchlist</span>}
      </span>
    </div>
  );
}
