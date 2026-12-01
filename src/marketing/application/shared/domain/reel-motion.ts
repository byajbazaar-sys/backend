import { ReelCameraMove, ReelMotionStrength } from '../enums';

/** A reel motion chosen by the jeweller. null on a campaign / scene = the default (the AI's move per scene). */
export interface ReelMotion {
  camera: ReelCameraMove;
  strength: ReelMotionStrength;
  /** Gentle movement around the piece ("rose petals drifting"); never the piece itself, never a person. */
  ambience?: string | null;
}

/** A motion the jeweller saved because it worked well for them. */
export interface SavedReelMotion extends ReelMotion {
  id: string;
  userId: string;
  name: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** What the reel worker does for a chosen motion (see reel-worker.notebook.ts → prepare_clip / circle_camera). */
export interface ReelMotionWorkerSpec {
  /** Keyframe move: push | dolly | tilt | crane. */
  move: 'push' | 'dolly' | 'tilt' | 'crane';
  /** push: pull back; dolly: to the left; tilt / crane: upwards. */
  reverse: boolean;
  /** Distance factor (1 = the default moves' own distance). */
  amount: number;
  /** Circular drift over the finished frames: 1 clockwise, -1 anticlockwise, 0 none. */
  circle: 0 | 1 | -1;
}
