// Writes the OpenAPI spec to docs/openapi.json so it can be committed and
// imported into Postman or other tools. Generated from the code, so it can't
// drift from what the API actually does.
// Usage: npm run openapi:export (needs a valid .env, like starting the app)
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { AppModule } from '../app.module';
import { buildOpenApi } from '../openapi';
import { configureApp } from '../setup';

const LIVE_URL = 'https://paysplit-api-vxho.onrender.com';

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error'],
  });
  configureApp(app);
  const doc = buildOpenApi(app);
  doc.servers = [
    { url: LIVE_URL, description: 'Live (Render)' },
    { url: 'http://localhost:3000', description: 'Local' },
  ];
  await app.close();

  const file = join(__dirname, '..', '..', 'docs', 'openapi.json');
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  console.log(`Wrote ${Object.keys(doc.paths).length} paths to ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
