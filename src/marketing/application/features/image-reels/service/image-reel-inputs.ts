import { InstagramPostOptions } from '../../../shared';
import { ScheduleMarketingPostItemInput } from '../../instagram';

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
  mode: 'single' | 'slideshow';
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

/** The music of posts scheduled with an uploaded track. */
export interface PostMusicInput {
  audioTrackId: string;
  /** Where in the track the music starts (default 0). */
  audioStartSeconds?: number;
  /** A Reel made from one photo: how long it is. */
  reelSeconds?: number;
  /** A slideshow: how long each photo stays on screen. */
  secondsPerPhoto?: number;
  /** Reels: keep their own sound (e.g. a voiceover) with the music softly under it (default true). */
  keepOriginalAudio?: boolean;
}

/**
 * Posts with music: each post's photo becomes a Reel, several photos one slideshow Reel, and a Reel gets the track
 * added. Each post keeps its own time (and caption, or the shared one).
 */
export interface ScheduleWithMusicInput {
  posts: {
    /** One photo or Reel, or 2+ photos for a slideshow. */
    items: ScheduleMarketingPostItemInput[];
    scheduledAt: string;
    caption?: string;
    /** A slideshow's name (default: its first photo's). */
    title?: string;
    /** Replaces the shared options for this post. */
    options?: InstagramPostOptions;
  }[];
  caption?: string;
  options?: InstagramPostOptions;
  music: PostMusicInput;
}
