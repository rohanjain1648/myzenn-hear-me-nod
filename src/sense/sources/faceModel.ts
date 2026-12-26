// A small made-up head, used by practice mode and by the tests. It produces the
// same landmark layout as the camera, so both go through the real detector.
import { LM } from '@/tools/hear-me-nod/features';

export interface Pose { pitch: number; yaw: number; roll: number; smile: number; brow: number; dx: number; dy: number; scale: number }
export const REST: Pose = { pitch: 0, yaw: 0, roll: 0, smile: 0, brow: 0, dx: 0, dy: 0, scale: 1 };

/** Head points in eye-widths: x right, y down, z towards the camera. */
const MODEL: Record<number, [number, number, number]> = {
  [LM.eyeOuterA]: [-0.5, 0, 0], [LM.eyeOuterB]: [0.5, 0, 0], [LM.nose]: [0, 0.42, 0.42],
  [LM.mouthA]: [-0.27, 0.85, 0.1], [LM.mouthB]: [0.27, 0.85, 0.1],
  [LM.lipTop]: [0, 0.83, 0.2], [LM.lipBottom]: [0, 0.87, 0.2],
  [LM.browA]: [-0.33, -0.28, 0.08], [LM.lidA]: [-0.3, -0.03, 0.05],
  [LM.browB]: [0.33, -0.28, 0.08], [LM.lidB]: [0.3, -0.03, 0.05],
};
const NECK = { y: 1.3, z: -0.9 };

export function facePoints(p: Pose, noise = 0, rand: () => number = Math.random): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = Array.from({ length: 478 }, () => [0, 0] as const);
  const size = 180 * p.scale;
  for (const [key, m] of Object.entries(MODEL)) {
    const i = Number(key);
    let [x, y, z] = m;
    if (i === LM.mouthA || i === LM.mouthB) { x *= 1 + 0.16 * p.smile; y -= 0.06 * p.smile; }
    if (i === LM.browA || i === LM.browB) y -= 0.08 * p.brow;
    // Pitch about the neck (positive = chin down), then yaw, then roll in the picture.
    const ry = y - NECK.y, rz = z - NECK.z;
    y = ry * Math.cos(p.pitch) + rz * Math.sin(p.pitch) + NECK.y;
    z = rz * Math.cos(p.pitch) - ry * Math.sin(p.pitch) + NECK.z;
    x = x * Math.cos(p.yaw) + z * Math.sin(p.yaw);
    const cx = x * Math.cos(p.roll) - (y - NECK.y) * Math.sin(p.roll);
    const cy = x * Math.sin(p.roll) + (y - NECK.y) * Math.cos(p.roll) + NECK.y;
    const jitter = () => (rand() + rand() - 1) * noise;
    out[i] = [640 + size * (cx + p.dx) + jitter(), 300 + size * (cy + p.dy) + jitter()];
  }
  return out;
}

const DEG = Math.PI / 180;
/** Offsets from rest at `s` seconds into each gesture. */
export const GESTURES = {
  nod: { secs: 1, at: (s: number): Partial<Pose> => ({ pitch: 11 * DEG * Math.sin(Math.PI * 2 * s) ** 2 }) },
  shake: { secs: 1.05, at: (s: number): Partial<Pose> => ({ yaw: 16 * DEG * Math.sin(Math.PI * 2 * s * 1.9) }) },
  wobble: { secs: 1.2, at: (s: number): Partial<Pose> => ({ roll: 9 * DEG * Math.sin(Math.PI * 2 * s * 1.67) }) },
};
export type Gesture = keyof typeof GESTURES;
