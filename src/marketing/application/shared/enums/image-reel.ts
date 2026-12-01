/** Photos + audio → Reels: where a reel is (made on the CPU of a Kaggle worker with ffmpeg). */
export enum EImageReelStatus {
  Waiting = 'WAITING',
  Rendering = 'RENDERING',
  Ready = 'READY',
  Failed = 'FAILED',
}

/** An uploaded audio track: UPLOADING until its file has arrived and passed the checks. */
export enum EAudioTrackStatus {
  Uploading = 'UPLOADING',
  Ready = 'READY',
}

/**
 * single = one Reel per photo; slideshow = one Reel showing the photos one after another; video = music added to a
 * Reel that already exists (its picture kept, its own sound kept under the music or replaced).
 */
export const IMAGE_REEL_MODES = ['single', 'slideshow', 'video'] as const;
export type ImageReelMode = (typeof IMAGE_REEL_MODES)[number];

/** Audio files a track may be (checked on the file's own bytes, not its name or the browser's type). */
export const AUDIO_TRACK_FORMATS = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'] as const;
export type AudioTrackFormat = (typeof AUDIO_TRACK_FORMATS)[number];

/** Types a browser reports for those files. */
export const AUDIO_TRACK_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/x-flac',
] as const;

/** Limits of photos + audio → Reels. */
export const IMAGE_REEL_LIMITS = {
  /** Audio upload size (a 10-minute 256 kbps MP3 is ~19 MB). */
  audioMaxBytes: 20 * 1024 * 1024,
  /** Through the API (base64 in JSON) when the direct upload is not possible: API Gateway / Lambda body limits. */
  audioInlineMaxBytes: 4 * 1024 * 1024,
  audioMinSeconds: 3,
  audioMaxSeconds: 600,
  /** Instagram's shortest Reel is 3 s; kept short so they render in a minute or two. */
  reelMinSeconds: 3,
  reelMaxSeconds: 90,
  /** Seconds each photo stays on screen in a slideshow. */
  slideMinSeconds: 1,
  slideMaxSeconds: 15,
  /** Photos per request: one Reel each (single) / in one Reel (slideshow). */
  singleMaxPhotos: 10,
  slideshowMinPhotos: 2,
  slideshowMaxPhotos: 20,
  /** Reels waiting or rendering per user. */
  maxActivePerUser: 20,
  /** Tracks kept per user (the oldest unused ones go first). */
  maxTracksPerUser: 20,
} as const;
