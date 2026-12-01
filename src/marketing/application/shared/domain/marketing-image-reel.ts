import { EImageReelStatus, ImageReelMode } from '../enums';

/** One finished marketing photo used in a Reel (a campaign scene image or a photoshoot photo), as it was chosen. */
export interface ImageReelPhoto {
  sourceType: 'campaign' | 'photoshoot';
  sourceId: string;
  sourceIndex: number;
  title: string;
  /** The stored photo at the time it was chosen. */
  imageKey: string;
}

/**
 * A Reel made from marketing photos and an uploaded audio track: one photo for `durationSeconds`, or a slideshow
 * (`secondsPerPhoto` each). The audio starts at `audioStartSeconds` and is cut to the Reel's length (repeated when
 * shorter). Reels made together share `batchId` (and one render job).
 */
export interface MarketingImageReel {
  id: string;
  userId: string;
  batchId: string;
  mode: ImageReelMode;
  title: string;
  photos: ImageReelPhoto[];
  /** The track it was made with (null once that track was deleted; the Reel keeps its video). */
  audioTrackId: string | null;
  /** The track's file at the time (renders read this). */
  audioKey: string;
  audioName: string;
  audioStartSeconds: number;
  /** Slideshow: each photo's time on screen; single: the whole Reel. */
  secondsPerPhoto: number;
  durationSeconds: number;
  videoKey: string | null;
  status: EImageReelStatus;
  progress: number;
  error?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}
