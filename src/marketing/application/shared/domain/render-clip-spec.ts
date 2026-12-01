import { ReelMotionWorkerSpec } from './reel-motion';

export interface RenderClipSpec {
  /** "scene-0" … "scene-4", or "logo". */
  key: string;
  sceneId?: string;
  imageKey: string;
  prompt: string;
  /** Destination key in the marketing bucket. */
  outputKey: string;
  /** A camera move the jeweller chose (absent = the move read from the prompt, as always). */
  motion?: ReelMotionWorkerSpec;
}
