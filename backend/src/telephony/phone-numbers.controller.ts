import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  AttachNumberDto,
  BuyNumberDto,
  ImportNumberDto,
} from './dto/provision-number.dto';
import { PhoneNumbersService } from './phone-numbers.service';

@Controller('phone-numbers')
export class PhoneNumbersController {
  constructor(private readonly service: PhoneNumbersService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.service.list(userId);
  }

  // Searching Twilio inventory hits their API, so rate-limit it.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('available')
  searchAvailable(
    @CurrentUser('id') _userId: string,
    @Query('areaCode') areaCode?: string,
    @Query('contains') contains?: string,
  ) {
    return this.service.searchAvailable({
      areaCode: areaCode ? parseInt(areaCode, 10) : undefined,
      contains: contains || undefined,
    });
  }

  // Buying a number is billable; rate-limit aggressively.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('buy')
  buy(@Body() dto: BuyNumberDto, @CurrentUser('id') userId: string) {
    return this.service.buy(userId, dto.phoneNumber, dto.agentId);
  }

  @Post('import')
  importExisting(
    @Body() dto: ImportNumberDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.service.importExisting(userId, dto);
  }

  @Patch(':id')
  attach(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachNumberDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.service.attach(userId, id, dto.agentId);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Query('release') release?: string,
  ) {
    return this.service.remove(userId, id, release === 'true');
  }
}
