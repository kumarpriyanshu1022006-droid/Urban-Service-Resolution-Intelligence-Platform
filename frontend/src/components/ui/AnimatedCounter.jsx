import React, { useEffect, useRef, useState } from 'react';

/**
 * Animated numeric counter that counts up once on first non-null view.
 * Honors prefers-reduced-motion and renders '-' when value is null/undefined.
 */
export default function AnimatedCounter({ value, decimals = 0, suffix = '', duration = 420 }) {
  const isValid = value !== null && value !== undefined && !Number.isNaN(Number(value));
  const target = isValid ? Number(value) : 0;
  const [display, setDisplay] = useState(target);
  const animatedOnceRef = useRef(false);

  useEffect(() => {
    if (!isValid) return;
    if (animatedOnceRef.current) {
      setDisplay(target);
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || target === 0) {
      animatedOnceRef.current = true;
      setDisplay(target);
      return;
    }

    let rafId = null;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(target * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        animatedOnceRef.current = true;
        setDisplay(target);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isValid, target, duration]);

  if (!isValid) {
    return <span>—</span>;
  }

  const formatted =
    decimals > 0
      ? Number(display).toFixed(decimals)
      : Math.round(display).toLocaleString();

  return (
    <span className="tabular-nums">
      {formatted}
      {suffix}
    </span>
  );
}
