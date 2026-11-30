import { ValidationPipe, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { GlobalResponseInterceptor, loadAppSettings } from '@shared-libs';
import * as serverlessExpress from '@vendia/serverless-express';
import { Context, Handler } from 'aws-lambda';
import { parse } from 'qs';

import { AppModule } from '../app.module';
import { OAUTH_WELL_KNOWN_ROUTES } from '../application';
import { IMsConfig, IApiOptions } from '../configurations';

let cachedServer: Handler;

async function bootstrap(): Promise<Handler> {
  if (cachedServer) {
    return cachedServer;
  }

  try {
    await loadAppSettings(); // settings from SSM (the Lambda env is capped at 4 KB)
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: ['error', 'warn', 'log'],
      rawBody: true,
      bodyParser: false,
    });

    app.useBodyParser('json', { limit: '10mb' });
    app.useBodyParser('urlencoded', { limit: '10mb', extended: true });

    // Enable CORS
    app.enableCors({
      origin: '*',
      methods: 'GET,PUT,PATCH,POST,DELETE',
      credentials: true,
    });

    // Query parser
    app
      .getHttpAdapter()
      .getInstance()
      .set('query parser', (str: string) => parse(str, { depth: Infinity }));

    // Global validation pipe. `whitelist` drops body fields a request model doesn't declare, so a client can never
    // slip extra properties (userType, googleId, resetPasswordToken …) into a record. Unlike local dev (main.ts) it
    // doesn't reject them, so older app versions that send extra fields keep working.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );

    // Global interceptor
    app.useGlobalInterceptors(new GlobalResponseInterceptor());

    const config = app.get<ConfigService<IMsConfig>>(ConfigService);
    const apiConfig = config.get<IApiOptions>('apiConfig');

    if (!apiConfig) {
      throw new Error('API configuration not found');
    }

    // Swagger configuration
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Byajbazaar')
      .setDescription('The Byajbazaar description')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter client user auth token',
        },
        'user',
      )
      .build();

    const GLOBAL_PREFIX = 'api/v1/';
    app.setGlobalPrefix(GLOBAL_PREFIX, {
      // OAuth / MCP discovery documents (ChatGPT plugin) live at the site root: /.well-known/…
      exclude: [{ path: '', method: RequestMethod.GET, version: '' }, ...OAUTH_WELL_KNOWN_ROUTES],
    });

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api-docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        docExpansion: 'none',
        filter: true,
        showRequestHeaders: true,
        tryItOutEnabled: true,
      },
    });

    await app.init();

    // Get the Express app instance from NestJS (created internally, no deprecated access)
    const expressApp = app.getHttpAdapter().getInstance();

    cachedServer = serverlessExpress.default({ app: expressApp });

    return cachedServer;
  } catch (error: any) {
    console.error('❌ Bootstrap error:', {
      message: error?.message,
      stack: error?.stack,
      name: error?.name,
    });
    throw error; // Re-throw to be caught by handler
  }
}

export const handler = async (event: any, context: Context, callback: any) => {
  // Set callbackWaitsForEmptyEventLoop to false to allow Lambda to freeze the event loop
  context.callbackWaitsForEmptyEventLoop = false;

  try {
    const server = await bootstrap();
    const result = await server(event, context, callback);
    return result;
  } catch (error: any) {
    const requestPath = event?.path || event?.requestContext?.http?.path || 'unknown';
    console.error('❌ Lambda handler error:', {
      message: error?.message,
      stack: error?.stack,
      name: error?.name,
      requestId: context.awsRequestId,
      path: requestPath,
      method: event?.requestContext?.http?.method || event?.httpMethod || 'unknown',
    });

    // Return a proper error response instead of letting it crash
    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        statusCode: 500,
        message: 'Internal server error',
        error: 'Internal Server Error',
        data: {},
        ...(process.env.NODE_ENV === 'development' && {
          details: error?.message,
          path: requestPath,
        }),
      }),
    };
  }
};
