import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  AttachSipEndpointDto,
  CreateSipEndpointDto,
} from './dto/create-sip-endpoint.dto';
import { SipService } from './sip.service';

@Controller('sip')
export class SipController {
  constructor(private readonly service: SipService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.service.list(userId);
  }

  // Provisioning hits Twilio's API and creates billable resources; rate-limit it.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  create(@Body() dto: CreateSipEndpointDto, @CurrentUser('id') userId: string) {
    return this.service.create(userId, dto);
  }

  // Re-syncs the Twilio SIP domain (Voice URL + auth) and rotates the password.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/repair')
  repair(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.service.repair(userId, id);
  }

  @Patch(':id')
  attach(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachSipEndpointDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.service.attach(userId, id, dto.agentId);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.service.remove(userId, id);
  }
}
