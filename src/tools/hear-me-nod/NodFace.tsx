import { useEffect, useRef } from 'react';

export interface FacePose { yaw: number; pitch: number; roll: number; smile: number; brow: number; seen: boolean }
export const STILL: FacePose = { yaw: 0, pitch: 0, roll: 0, smile: 0, brow: 0, seen: true };

const mouth = (s: number) => `M ${70 - s * 9} ${134 - s * 7} Q 100 ${136 + s * 34} ${130 + s * 9} ${134 - s * 7}`;

/** A simple drawn face that follows a pose every frame, without re-rendering React. */
export function NodFace({ pose, label, className }: { pose: () => FacePose; label: string; className?: string }) {
  const head = useRef<SVGGElement>(null);
  const features = useRef<SVGGElement>(null);
  const lips = useRef<SVGPathElement>(null);
  const brows = useRef<SVGGElement>(null);
  const read = useRef(pose);
  read.current = pose;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const p = read.current();
      head.current?.setAttribute('transform', `rotate(${(p.roll * 57.3).toFixed(2)} 100 170) translate(${(p.yaw * 8).toFixed(2)} ${(p.pitch * 10).toFixed(2)})`);
      head.current?.setAttribute('opacity', p.seen ? '1' : '0.25');
      features.current?.setAttribute('transform', `translate(${(p.yaw * 26).toFixed(2)} ${(p.pitch * 22).toFixed(2)})`);
      lips.current?.setAttribute('d', mouth(Math.max(0, Math.min(1, p.smile))));
      brows.current?.setAttribute('transform', `translate(0 ${(-10 * p.brow).toFixed(2)})`);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={label} className={className}>
      <g ref={head}>
        <circle cx="100" cy="100" r="78" fill="hsl(var(--smile))" />
        <g ref={features} stroke="#1c1208" strokeWidth="7" strokeLinecap="round" fill="none">
          <circle cx="72" cy="92" r="6.5" fill="#1c1208" stroke="none" />
          <circle cx="128" cy="92" r="6.5" fill="#1c1208" stroke="none" />
          <g ref={brows}>
            <path d="M 59 72 Q 71 65 84 71" />
            <path d="M 116 71 Q 129 65 141 72" />
          </g>
          <path ref={lips} d={mouth(0)} />
        </g>
      </g>
    </svg>
  );
}
