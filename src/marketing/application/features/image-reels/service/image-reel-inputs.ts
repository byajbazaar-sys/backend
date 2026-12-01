import { ImageReelMode } from '../../../shared';

export interface CreateAudioUploadInput {
  fileName: string;
  mimeType: string;
  bytes: number;
  /** The jeweller confirms they have the rights to use this audio (it is not Instagram's licensed music). */
  rightsConfirmed: boolean;
}

export interface ImageReelPhotoInput {
  sourceType: 'campaign' | 'photoshoot';
  sourceId: string;
  sourceIndex: number;
}

export interface CreateImageReelsInput {
  /** single: one Reel per photo; slideshow: one Reel of all the photos. */
  mode: ImageReelMode;
  photos: ImageReelPhotoInput[];
  audioTrackId: string;
  /** Where in the track the Reel's audio starts (default 0). */
  audioStartSeconds?: number;
  /** single: how long each Reel is. */
  durationSeconds?: number;
  /** slideshow: how long each photo stays on screen. */
  secondsPerPhoto?: number;
  /** slideshow: a name for the Reel (default: the first photo's). */
  title?: string;
}
