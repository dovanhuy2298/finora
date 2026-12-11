import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AppLogger } from './logging/app-logger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: new AppLogger() });
  // Import uploads files as base64 JSON (15 MB file ~ 20 MB body).
  app.useBodyParser('json', { limit: '24mb' });
  await app.listen(Number(process.env.PORT ?? 4000), '0.0.0.0');
}
bootstrap();
