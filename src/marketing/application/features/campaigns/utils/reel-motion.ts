import { hasPeople, RISKY_MOTION } from './marketing.prompts';
import {
  REEL_AMBIENCE_MAX,
  REEL_CAMERA_MOVES,
  REEL_MOTION_STRENGTHS,
  ReelCameraMove,
  ReelMotion,
  ReelMotionStrength,
  ReelMotionWorkerSpec,
} from '../../../shared';

/**
 * A reel motion the jeweller chose: checked, turned into the CAMERA sentence of the video prompt and into the reel
 * worker's keyframe spec — the two always describe the same move (the worker also reads the move from the text for
 * the fast engine, which has no keyframes).
 */

const MOVE_TEXT: Record<ReelCameraMove, string> = {
  'push-in': 'camera push-in towards the jewellery',
  'pull-back': 'camera pull back from the jewellery',
  'slide-left': 'sideways camera dolly to the left past the jewellery',
  'slide-right': 'sideways camera dolly to the right past the jewellery',
  'tilt-down': 'camera tilt down onto the jewellery',
  'tilt-up': 'camera tilt up across the jewellery',
  'crane-down': 'camera crane down to the jewellery',
  'crane-up': 'camera crane up from the jewellery',
  // The circle is added over the finished frames; the generated clip itself is the gentlest, best-tested move.
  'circle-clockwise': 'camera push-in towards the jewellery',
  'circle-anticlockwise': 'camera push-in towards the jewellery',
};

const PACE: Record<ReelMotionStrength, string> = {
  subtle: 'very slow, subtle',
  normal: 'slow',
  strong: 'steady, more pronounced',
};

const KEYFRAMES: Record<ReelCameraMove, Pick<ReelMotionWorkerSpec, 'move' | 'reverse' | 'circle'>> = {
  'push-in': { move: 'push', reverse: false, circle: 0 },
  'pull-back': { move: 'push', reverse: true, circle: 0 },
  'slide-left': { move: 'dolly', reverse: true, circle: 0 },
  'slide-right': { move: 'dolly', reverse: false, circle: 0 },
  'tilt-down': { move: 'tilt', reverse: false, circle: 0 },
  'tilt-up': { move: 'tilt', reverse: true, circle: 0 },
  'crane-down': { move: 'crane', reverse: false, circle: 0 },
  'crane-up': { move: 'crane', reverse: true, circle: 0 },
  'circle-clockwise': { move: 'push', reverse: false, circle: 1 },
  'circle-anticlockwise': { move: 'push', reverse: false, circle: -1 },
};

/** Distance of the move: normal = exactly the default moves' (no change to what works today). */
const AMOUNT: Record<ReelMotionStrength, number> = { subtle: 0.6, normal: 1, strong: 1.35 };

const AMBIENCE_CHARS = /^[A-Za-z][A-Za-z ,'-]*$/;

/** A reel motion from a request, or why it cannot be used (the request is refused with that reason). */
export function parseReelMotion(raw: unknown): { motion: ReelMotion } | { problem: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problem: 'Choose a camera move.' };
  const r = raw as Record<string, unknown>;
  const camera = (typeof r.camera === 'string' ? r.camera : '') as ReelCameraMove;
  if (!(REEL_CAMERA_MOVES as readonly string[]).includes(camera)) return { problem: 'Unknown camera move.' };
  const strength = (r.strength ?? 'normal') as ReelMotionStrength;
  if (!(REEL_MOTION_STRENGTHS as readonly string[]).includes(strength)) return { problem: 'Unknown motion strength.' };
  const ambience =
    typeof r.ambience === 'string'
      ? r.ambience
          .replace(/\s+/g, ' ')
          .replace(/[\s.,]+$/, '')
          .trim()
      : '';
  if (ambience) {
    if (ambience.length > REEL_AMBIENCE_MAX) {
      return { problem: `Keep the ambience under ${REEL_AMBIENCE_MAX} characters.` };
    }
    if (!AMBIENCE_CHARS.test(ambience)) {
      return { problem: 'Write the ambience in English words (e.g. "rose petals drifting").' };
    }
    // The same rules as the AI's own motions: the jewellery stays still, no people or hands.
    if (RISKY_MOTION.test(ambience)) {
      return { problem: 'The ambience cannot move, turn or hold the jewellery — the camera does the moving.' };
    }
    if (hasPeople(ambience)) return { problem: 'Reels show the jewellery only — leave people and hands out.' };
  }
  return { motion: { camera, strength, ambience: ambience || null } };
}

/** The CAMERA sentence for a chosen motion (no speed word in MOVE_TEXT: the pace comes first). */
export function reelMotionCameraText(motion: ReelMotion): string {
  return `${PACE[motion.strength] ?? PACE.normal} ${MOVE_TEXT[motion.camera] ?? MOVE_TEXT['push-in']}`;
}

/** What the reel worker does for it. */
export function reelMotionWorkerSpec(motion: ReelMotion): ReelMotionWorkerSpec {
  return { ...(KEYFRAMES[motion.camera] ?? KEYFRAMES['push-in']), amount: AMOUNT[motion.strength] ?? 1 };
}

/** Same motion (for "already saved" checks). */
export function sameReelMotion(a: ReelMotion, b: ReelMotion): boolean {
  return a.camera === b.camera && a.strength === b.strength && (a.ambience ?? '') === (b.ambience ?? '');
}
