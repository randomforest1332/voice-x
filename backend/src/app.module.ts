import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AgentsModule } from './agents/agents.module';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { CallsModule } from './calls/calls.module';
import configuration from './config/configuration';
import { HealthController } from './health.controller';
import { KnowledgeModule } from './knowledge/knowledge.module';
import { PrismaModule } from './prisma/prisma.module';
import { SipModule } from './sip/sip.module';
import { TelephonyModule } from './telephony/telephony.module';
import { ToolsModule } from './tools/tools.module';
import { XaiModule } from './xai/xai.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    PrismaModule,
    AuthModule,
    XaiModule,
    AgentsModule,
    CallsModule,
    TelephonyModule,
    SipModule,
    ToolsModule,
    KnowledgeModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: rate-limit first, then require a valid Supabase session on
    // every route (except those marked @Public()).
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
