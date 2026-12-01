import { AudioTrackFormat, EAudioTrackStatus } from '../enums';

/**
 * An audio track the jeweller uploaded for Reels (their own music or voice — they confirm they have the rights to it;
 * this is not Instagram's licensed music). Private in the marketing bucket; reused by later Reels.
 */
export interface MarketingAudioTrack {
  id: string;
  userId: string;
  /** The file name it was uploaded with (shown in the app). */
  name: string;
  key: string;
  /** What the file really is (read from its bytes once uploaded); null while uploading. */
  format: AudioTrackFormat | null;
  /** The type the upload was signed for. */
  mimeType: string;
  bytes: number | null;
  durationSeconds: number | null;
  status: EAudioTrackStatus;
  /** When the jeweller confirmed they may use this audio. */
  rightsConfirmedAt: Date;
  lastUsedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}
