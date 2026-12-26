// Turns face landmarks into a few numbers that stay the same when you sit
// closer, sit further away or slide sideways.

// MediaPipe Face Mesh numbering, as used by the SmartSpectra FACE_LANDMARKS metric.
export const LM = {
  nose: 1, eyeOuterA: 33, eyeOuterB: 263,
  mouthA: 61, mouthB: 291, lipTop: 13, lipBottom: 14,
  browA: 105, lidA: 159, browB: 334, lidB: 386,
} as const;

type Point = readonly [number, number];

export interface Features {
  /** Milliseconds. */
  t: number;
  /** Nose offset from the eye line, in eye-widths. Changes when the head turns, not when it slides. */
  yaw: number;
  pitch: number;
  /** Nose height in the picture, in eye-widths. Changes with nods and with body movement. */
  bob: number;
  /** Head tilt in radians. */
  roll: number;
  mouthWidth: number;
  /** How far the mouth corners sit above the middle of the lips. */
  cornerLift: number;
  brow: number;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const NEEDED = Object.values(LM);

export function extract(points: ArrayLike<Point>, t: number): Features | null {
  for (const i of NEEDED) {
    const q = points[i];
    if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) return null;
  }
  // Order the eyes left to right in the picture, so a mirrored camera behaves the same.
  let a = points[LM.eyeOuterA], b = points[LM.eyeOuterB];
  if (a[0] > b[0]) [a, b] = [b, a];
  const width = dist(a, b);
  if (width < 1e-6) return null;
  const ux = (b[0] - a[0]) / width, uy = (b[1] - a[1]) / width;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  // Measure along the head's own axes, so a tilt is not mistaken for a turn.
  const local = (q: Point): Point => {
    const dx = q[0] - mx, dy = q[1] - my;
    return [(dx * ux + dy * uy) / width, (-dx * uy + dy * ux) / width];
  };
  const nose = local(points[LM.nose]);
  const m1 = local(points[LM.mouthA]), m2 = local(points[LM.mouthB]);
  const lipY = (local(points[LM.lipTop])[1] + local(points[LM.lipBottom])[1]) / 2;
  return {
    t,
    yaw: nose[0],
    pitch: nose[1],
    bob: points[LM.nose][1] / width,
    roll: Math.atan2(uy, ux),
    mouthWidth: Math.hypot(m1[0] - m2[0], m1[1] - m2[1]),
    cornerLift: lipY - (m1[1] + m2[1]) / 2,
    brow: (dist(points[LM.browA], points[LM.lidA]) + dist(points[LM.browB], points[LM.lidB])) / 2 / width,
  };
}
