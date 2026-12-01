import { PhotoshootShotView } from './photoshoot-shot-view';
import { Photoshoot } from '../../../shared';
import { KaggleJobStatusView } from '../../kaggle';

export interface PhotoshootView extends Omit<Photoshoot, 'sourceImageKey' | 'referenceImageKeys'> {
  sourceImageUrl?: string;
  /** The product's other photos (references), in order. */
  referenceImageUrls?: string[];
  shots: PhotoshootShotView[];
  /** Latest run of the Kaggle image notebook for this shoot. */
  imageJob?: KaggleJobStatusView;
}
