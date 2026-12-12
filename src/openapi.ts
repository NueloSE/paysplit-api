import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// One definition of the API docs, used by /docs and by the export script.
export function buildOpenApi(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('PaySplit API')
    .setDescription(
      'Salary splitting API. All amounts are integers in kobo (NGN 1 = 100 kobo). ' +
        'Authenticate with POST /api/v1/auth/login and send the access token as a Bearer token.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}
