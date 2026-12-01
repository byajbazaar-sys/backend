import { AudioTrackFormat, EAudioTrackStatus, EImageReelStatus, ImageReelMode } from '../../../shared';
import { KaggleJobStatusView } from '../../kaggle';

export interface AudioTrackView {
  id: string;
  name: string;
  format: AudioTrackFormat | null;
  bytes: number | null;
  durationSeconds: number | null;
  status: EAudioTrackStatus;
  /** To play it back in the app (signed). */
  url?: string;
  createdAt?: Date;
  lastUsedAt?: Date | null;
}

export interface AudioUploadView {
  track: AudioTrackView;
  /** PUT the file here, with exactly these headers. */
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
  /** Files up to this size may also be sent through the API (PUT …/content) when the direct upload is blocked. */
  inlineMaxBytes: number;
}

export interface ImageReelPhotoView {
  /** imageReel / a campaign Reel: the Reel music was added to (`video` mode). */
  sourceType: 'campaign' | 'photoshoot' | 'imageReel';
  sourceId: string;
  sourceIndex: number | null;
  title: string;
  imageUrl?: string;
}

export interface ImageReelView {
  id: string;
  batchId: string;
  mode: ImageReelMode;
  title: string;
  photos: ImageReelPhotoView[];
  audioTrackId: string | null;
  audioName: string;
  audioStartSeconds: number;
  secondsPerPhoto: number;
  durationSeconds: number;
  status: EImageReelStatus;
  progress: number;
  error?: string | null;
  videoUrl?: string;
  /** The first photo (cover in lists and the planner). */
  thumbnailUrl?: string;
  createdAt?: Date;
  /** The render it is in, while it is being made. */
  job?: KaggleJobStatusView | null;
}
