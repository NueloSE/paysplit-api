import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

// Amounts are BigInt kobo in the database. JSON has no BigInt, so we send them
// as plain integers. Safe up to ~NGN 90 trillion (Number.MAX_SAFE_INTEGER kobo).
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

async function bootstrap() {
  // rawBody is needed later to verify webhook payloads.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.useLogger(app.get(Logger));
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

  const config = new DocumentBuilder()
    .setTitle('PaySplit API')
    .setDescription(
      'Salary splitting API. All amounts are integers in kobo (NGN 1 = 100 kobo).',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));

  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

bootstrap();
