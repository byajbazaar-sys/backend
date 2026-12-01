/**
 * Camera moves a jeweller can choose for a reel (instead of the default: a different safe move per scene, picked by
 * the AI). Every move is made by the camera — the jewellery never turns (a real orbit warps the piece):
 *  - push-in / pull-back, slide-left / slide-right, tilt-down / tilt-up, crane-down / crane-up: the clip's first and
 *    last keyframes are crops of the still, exactly like the default moves;
 *  - circle-clockwise / circle-anticlockwise: a slow circular camera drift added over the finished frames (after the
 *    real product is locked in and checked), on top of a gentle push-in.
 */
export const REEL_CAMERA_MOVES = [
  'push-in',
  'pull-back',
  'slide-left',
  'slide-right',
  'tilt-down',
  'tilt-up',
  'crane-down',
  'crane-up',
  'circle-clockwise',
  'circle-anticlockwise',
] as const;

export type ReelCameraMove = (typeof REEL_CAMERA_MOVES)[number];

/** How far the camera travels: normal = the default moves' own distance. */
export const REEL_MOTION_STRENGTHS = ['subtle', 'normal', 'strong'] as const;

export type ReelMotionStrength = (typeof REEL_MOTION_STRENGTHS)[number];

/** Optional ambience words ("rose petals drifting"): at most this long. */
export const REEL_AMBIENCE_MAX = 80;
/** Saved motions per jeweller. */
export const MAX_SAVED_REEL_MOTIONS = 30;
