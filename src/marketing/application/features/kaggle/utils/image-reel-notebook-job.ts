/** What the photo-Reel notebook receives: the Reels of one request, each with signed URLs to read and to upload. */
export interface ImageReelNotebookJob {
  jobId: string;
  token: string;
  wsUrl: string;
  apiBaseUrl?: string;
  reels: ImageReelNotebookSpec[];
}

export interface ImageReelNotebookSpec {
  reelId: string;
  title: string;
  mode: 'single' | 'slideshow';
  /** Signed URLs of the photos, in order (one for a single-photo Reel). */
  photoUrls: string[];
  audioUrl: string;
  audioStartSeconds: number;
  /** Slideshow: each photo's time on screen. */
  secondsPerPhoto: number;
  durationSeconds: number;
  /** Where to PUT the MP4 (Content-Type video/mp4). */
  uploadUrl: string;
}
