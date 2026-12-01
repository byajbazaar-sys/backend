import { EImageReelStatus, ImageReelMode } from '../enums';

/**
 * One finished marketing photo used in a Reel (a campaign scene image or a photoshoot photo), as it was chosen — or,
 * in `video` mode, the Reel the music is added to (a campaign scene video, an older merged film, or a Reel with music).
 */
export interface ImageReelPhoto {
  sourceType: 'campaign' | 'photoshoot' | 'imageReel';
  sourceId: string;
  /** Scene / photo number; null for a merged film or a Reel with music. */
  sourceIndex: number | null;
  title: string;
  /** The stored photo at the time it was chosen (`video` mode: the video's still, shown as its thumbnail; may be ''). */
  imageKey: string;
  /** `video` mode: the stored video whose picture is used. */
  videoKey?: string;
}

/**
 * A Reel made from marketing photos and an uploaded audio track: one photo for `durationSeconds`, or a slideshow
 * (`secondsPerPhoto` each) — or an existing Reel with the track added (`video`: as long as that video, known once made).
 * The audio starts at `audioStartSeconds` and is cut to the Reel's length (repeated when shorter). Reels made together
 * share `batchId` (and one render job).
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
  /** `video` mode: the Reel's own sound (e.g. a voiceover) stays, with the music softly under it. */
  keepOriginalAudio?: boolean;
  videoKey: string | null;
  status: EImageReelStatus;
  progress: number;
  error?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}
