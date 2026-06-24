import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { Server } from 'http';
import { NextFunction, Request, Response } from 'express';
import { WebSocketServer } from 'ws';
import { AppModule } from './app.module';
import { TelephonyBridgeService } from './telephony/telephony-bridge.service';

// Twilio Media Streams connect over a raw WebSocket — not Socket.IO — so we
// attach a `ws` server to Nest's HTTP server on a dedicated path and hand each
// connection to the telephony bridge.
const MEDIA_STREAM_PATH = '/api/telephony/media';

async function bootstrap(): Promise<void> {
  // Enable all log levels so nothing is silently swallowed in dev/debugging.
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log', 'debug', 'verbose'],
  });
  const config = app.get(ConfigService);

  app.use(helmet());

  // Log every HTTP request with method, path, status and duration. Inbound
  // telephony/SIP webhooks land here, so a glance at the console shows whether
  // Twilio actually reached us (vs. failing upstream at the SIP layer).
  const httpLogger = new Logger('HTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - start;
      const line = `${req.method} ${req.originalUrl} → ${res.statusCode} (${ms}ms)`;
      if (res.statusCode >= 500) httpLogger.error(line);
      else if (res.statusCode >= 400) httpLogger.warn(line);
      else httpLogger.log(line);
    });
    next();
  });

  app.enableCors({
    origin: config.get<string>('allowedOrigin'),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const bridge = app.get(TelephonyBridgeService);
  const httpServer = app.getHttpServer() as Server;
  const mediaWss = new WebSocketServer({
    server: httpServer,
    path: MEDIA_STREAM_PATH,
  });
  mediaWss.on('connection', (socket, req) => {
    bridge.handleConnection(socket, req);
  });
  // The ws server shares Nest's HTTP server; swallow its error events so a
  // listen-level failure surfaces through Nest instead of as an unhandled throw.
  mediaWss.on('error', () => undefined);

  const port = config.get<number>('port') ?? 3001;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Backend listening on http://localhost:${port}/api`);
}

void bootstrap();
