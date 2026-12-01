/** Object keys in the marketing bucket. Versioned with a timestamp so a regenerated asset never serves a cached old file. */
export const MarketingKeys = {
  source: (userId: string, campaignId: string, ext: string) => `campaigns/${userId}/${campaignId}/source.${ext}`,
  /** The n-th reference photo of the campaign's product (1-based). */
  reference: (userId: string, campaignId: string, n: number, ext: string) =>
    `campaigns/${userId}/${campaignId}/reference-${n}.${ext}`,
  sceneImage: (userId: string, campaignId: string, index: number) =>
    `campaigns/${userId}/${campaignId}/scene-${index}-${Date.now()}.jpg`,
  sceneVideo: (userId: string, campaignId: string, index: number) =>
    `campaigns/${userId}/${campaignId}/scene-${index}-${Date.now()}.mp4`,
  merged: (userId: string, campaignId: string) => `campaigns/${userId}/${campaignId}/merged-${Date.now()}.mp4`,
  logoImage: (userId: string) => `brands/${userId}/logo-${Date.now()}.jpg`,
  logoVideo: (userId: string) => `brands/${userId}/logo-${Date.now()}.mp4`,
  voiceSample: (userId: string, voiceoverId: string, ext: string) =>
    `voiceovers/${userId}/${voiceoverId}/sample.${ext}`,
  voiceAudio: (userId: string, voiceoverId: string) => `voiceovers/${userId}/${voiceoverId}/voice-${Date.now()}.mp3`,
  campaignPrefix: (userId: string, campaignId: string) => `campaigns/${userId}/${campaignId}/`,
  /** An uploaded audio track (private: signed URLs only, never the media CDN). */
  audioTrack: (userId: string, trackId: string, ext: string) => `audio-tracks/${userId}/${trackId}/track.${ext}`,
  /** A Reel made from photos + audio. */
  imageReelVideo: (userId: string, reelId: string) => `image-reels/${userId}/${reelId}/reel-${Date.now()}.mp4`,
};

/**
 * Where the product mask of a delivered still lives (PNG next to the image): the image notebook uploads it, the video
 * notebook locks those real product pixels into every frame of the scene's clip.
 */
export const productMaskKey = (imageKey: string): string => `${imageKey.replace(/\.(jpe?g|png|webp)$/i, '')}-mask.png`;

export const sceneClipKey = (index: number) => `scene-${index}`;
export const LOGO_CLIP_KEY = 'logo';
export const sceneIndexFromClipKey = (key: string): number | null => {
  const m = /^scene-(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
};
