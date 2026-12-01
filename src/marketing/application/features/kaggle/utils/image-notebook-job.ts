import { ImageNotebookTarget } from './image-notebook-target';

export interface ImageNotebookJob {
  jobId: string;
  token: string;
  wsUrl: string;
  apiBaseUrl?: string;
  sourceImageUrl?: string;
  /** Other photos of the same product (never another product's): they help the analyst read the piece. */
  referenceImageUrls?: string[];
  type: 'campaign' | 'photoshoot' | 'logo';
  /** exact = cut-out product + new background; ai = full AI scene (FLUX.2 [klein]). */
  mode: 'exact' | 'ai';
  title: string;
  style?: string;
  /** Metal the jeweller gave (gold | silver | rose_gold | platinum); it wins over what the analyst reads. */
  metal?: string;
  /** Who the piece is for, when its name says so; otherwise the analyst decides from the photo. */
  wearer?: 'male' | 'female';
  targets: ImageNotebookTarget[];
  /** Hugging Face token for the gated FLUX.2 [klein] 9B (required). */
  hfToken?: string;
}
