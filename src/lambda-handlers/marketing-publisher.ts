import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadAppSettings } from '@shared-libs';
import { Context, Handler } from 'aws-lambda';

import { AppModule } from '../app.module';
import { MarketingImageReelsService, MarketingPublishingService, MarketingRenderService } from '../marketing';

let cachedApp: INestApplicationContext;

async function bootstrap(): Promise<INestApplicationContext> {
  if (cachedApp) return cachedApp;
  await loadAppSettings(); // settings from SSM (the Lambda env is capped at 4 KB)
  cachedApp = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  return cachedApp;
}

export const handler: Handler = async (
  _event: unknown,
  context: Context,
): Promise<Awaited<ReturnType<MarketingPublishingService['publishDuePosts']>>> => {
  context.callbackWaitsForEmptyEventLoop = false;
  const app = await bootstrap();
  // Every minute anyway: also keeps one warm GPU worker up during the always-ready hours (admin → Kaggle). Never
  // in the way of publishing.
  await app
    .get(MarketingRenderService)
    .keepReady()
    .catch((err: Error) => console.warn('Always ready: check failed', err.message));
  if (new Date().getUTCMinutes() === 17) {
    // Hourly: photo-Reel uploads never finished, Reels that failed long ago.
    await app
      .get(MarketingImageReelsService)
      .cleanup()
      .catch((err: Error) => console.warn('Photo reels: cleanup failed', err.message));
  }
  return app.get(MarketingPublishingService).publishDuePosts();
};
