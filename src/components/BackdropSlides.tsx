import React, { useEffect, useState } from 'react';

const SLIDES = [
  '/assets/backgrounds/jhb-skyline.jpg',
  '/assets/backgrounds/jhb-sandton.jpg',
  '/assets/backgrounds/jhb-hillbrow.jpg',
  '/assets/backgrounds/jhb-rail.jpg',
];

/**
 * Full-screen, slowly cross-fading photo backdrop for the sign-in screen.
 * Loads only the primary slide on initial paint, then defers secondary slides
 * to keep first-load bandwidth fast.
 */
export function BackdropSlides() {
  const [showAllSlides, setShowAllSlides] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const timer = window.setTimeout(() => setShowAllSlides(true), 3500);
    return () => window.clearTimeout(timer);
  }, []);

  const visibleSlides = showAllSlides ? SLIDES : SLIDES.slice(0, 1);

  return (
    <div className="backdrop-slides no-print" aria-hidden="true">
      {visibleSlides.map((src, i) => (
        <div
          key={src}
          className="backdrop-slide"
          style={{ backgroundImage: `url(${src})`, animationDelay: `${i * 8}s` }}
        />
      ))}
      <div className="backdrop-shade" />
    </div>
  );
}
