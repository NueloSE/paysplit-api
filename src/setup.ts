import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

// Shared by main.ts and the tests so both run the app the same way.
export function configureApp(app: NestExpressApplication) {
  // Render sits behind a proxy; this makes req.ip the real client IP.
  app.set('trust proxy', 1);
  app.useBodyParser('json', { limit: '5mb' }); // selfies are sent as base64
  app.use(helmet());
  app.enableCors();
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'docs'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip fields that aren't in the DTO
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}
