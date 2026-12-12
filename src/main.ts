import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { buildOpenApi } from './openapi';
import { configureApp } from './setup';

async function bootstrap() {
  // rawBody is kept so webhook payloads can be verified exactly as received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.useLogger(app.get(Logger));
  configureApp(app);
  SwaggerModule.setup('docs', app, buildOpenApi(app));
  await app.listen(process.env.PORT ?? 3000);
  await logOutboundIp(app.get(Logger));
}

// Flutterwave only accepts calls from whitelisted IPs. Logging the IP this
// server calls out from tells us which address to whitelist.
async function logOutboundIp(logger: Logger) {
  if (process.env.NODE_ENV !== 'production') return;
  try {
    const res = await fetch('https://api.ipify.org', {
      signal: AbortSignal.timeout(5000),
    });
    logger.log(
      `Outbound IP (whitelist this in Flutterwave): ${await res.text()}`,
      'Bootstrap',
    );
  } catch {
    logger.warn('Could not look up the outbound IP', 'Bootstrap');
  }
}

if (require.main === module) {
  bootstrap();
}
