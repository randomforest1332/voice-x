import { Module } from '@nestjs/common';
import { CallsModule } from '../calls/calls.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { ToolsModule } from '../tools/tools.module';
import { XaiModule } from '../xai/xai.module';
import { PhoneNumbersController } from './phone-numbers.controller';
import { PhoneNumbersService } from './phone-numbers.service';
import { SecretCipher } from './secret-cipher.service';
import { TelephonyBridgeService } from './telephony-bridge.service';
import { TelephonyController } from './telephony.controller';
import { TwilioService } from './twilio.service';

@Module({
  imports: [XaiModule, ToolsModule, CallsModule, KnowledgeModule],
  controllers: [TelephonyController, PhoneNumbersController],
  providers: [
    TwilioService,
    PhoneNumbersService,
    TelephonyBridgeService,
    SecretCipher,
  ],
  exports: [TelephonyBridgeService, TwilioService, SecretCipher],
})
export class TelephonyModule {}
