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
  mode: 'single' | 'slideshow' | 'video';
  /** Signed URLs of the photos, in order (one for a single-photo Reel; none in `video` mode). */
  photoUrls: string[];
  /** `video` mode: the Reel the music is added to. */
  videoUrl?: string;
  /** `video` mode: keep the Reel's own sound under the music (when it has any). */
  keepOriginalAudio?: boolean;
  audioUrl: string;
  audioStartSeconds: number;
  /** Slideshow: each photo's time on screen. */
  secondsPerPhoto: number;
  /** `video` mode: 0 — the video's own length (at most 90 s) is used. */
  durationSeconds: number;
  /** Where to PUT the MP4 (Content-Type video/mp4). */
  uploadUrl: string;
}
