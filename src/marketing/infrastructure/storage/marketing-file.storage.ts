import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';
import { S3FileStorage } from '@shared-libs';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { IMarketingFileStorage } from '../../application';
import { MarketingConfig } from '../../marketing.config';

/**
 * Marketing's own private bucket (MARKETING_S3_*): campaign / photoshoot images, clips and Reels, brand logos.
 * With MARKETING_MEDIA_CDN_URL set, reads go through the media CDN Worker (stable, edge-cached URLs); otherwise
 * signed B2 URLs. Uploads always use presigned PUT URLs.
 */
@Injectable()
export class MarketingFileStorage extends S3FileStorage implements IMarketingFileStorage {
  constructor(config: MarketingConfig, @InjectPinoLogger(MarketingFileStorage.name) logger: PinoLogger) {
    super(config.storage, logger);
  }

  // Getter (not a field): implements the abstract accessor on S3FileStorage.
  // eslint-disable-next-line @typescript-eslint/class-literal-property-style
  public get isPublic(): boolean {
    return false;
  }

  /** Size of a stored file (HEAD, nothing downloaded), or null when it is not there. */
  public async sizeAsync(path: string): Promise<number | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.storageOptions.bucket, Key: this.resolveKey(path) }),
      );
      return typeof head.ContentLength === 'number' ? head.ContentLength : null;
    } catch (err) {
      const name = (err as { name?: string; code?: string }).name ?? (err as { code?: string }).code;
      if (name === 'NotFound' || name === 'NoSuchKey') return null;
      throw err;
    }
  }
}
