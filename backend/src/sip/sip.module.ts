import { Module } from '@nestjs/common';
import { TelephonyModule } from '../telephony/telephony.module';
import { SipVoiceController } from './sip-voice.controller';
import { SipController } from './sip.controller';
import { SipService } from './sip.service';

/**
 * Enterprise SIP connectivity. Provisions Twilio SIP Domains (digest-auth) that
 * bridge inbound SIP calls — from a softphone like Zoiper or a customer PBX — to
 * an agent through the existing Media Streams bridge. Reuses TwilioService and
 * SecretCipher exported by TelephonyModule.
 */
@Module({
  imports: [TelephonyModule],
  controllers: [SipController, SipVoiceController],
  providers: [SipService],
})
export class SipModule {}
