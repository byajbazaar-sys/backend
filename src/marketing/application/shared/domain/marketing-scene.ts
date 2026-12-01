import { ReelMotion } from './reel-motion';
import { EAssetStatus } from '../enums';

/** One of the 5 scenes of a campaign. */
export interface MarketingScene {
  id: string;
  campaignId: string;
  index: number;
  /** Image-to-image prompt (scene). */
  imagePrompt: string;
  /** Camera / motion prompt for the video model. */
  motionPrompt: string;
  /** The jeweller's move for this scene (chosen when re-making its video); null = the campaign's. */
  motion?: ReelMotion | null;
  imageKey?: string | null;
  imageStatus: EAssetStatus;
  videoKey?: string | null;
  videoStatus: EAssetStatus;
  error?: string | null;
  updatedAt?: Date;
}
