import { ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { validateEnvironment } from './config/environment';

async function bootstrap(): Promise<void> {
  validateEnvironment();

  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.enableCors({
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3200').split(','),
    credentials: true,
  });

  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      // Implicit conversion is deliberately off.
      //
      // It coerces before validation, so `@IsBoolean()` never sees what the
      // caller actually sent: any non-empty string becomes `true`. Posting
      // `emailConsent: "OPTED_OUT"` — a plausible mistake, and the exact
      // wording used elsewhere in this product — stored `true` and the contact
      // became mailable. A type error on a consent flag has to fail the
      // request, not resolve to the permissive value.
      //
      // Query params are strings, so anything reading one converts explicitly:
      // `@Type(() => Number)` on PaginationQuery, `@Transform(toBool)` on the
      // list filters.
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const openapi = new DocumentBuilder()
    .setTitle('Orbit API')
    .setDescription(
      'Jira-style project management with Email and WhatsApp communication ' +
        'delivered through Salesforce Marketing Cloud and the Meta WhatsApp Cloud API.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, openapi));

  await app.listen(Number(process.env.PORT ?? 3201));
}

void bootstrap();
