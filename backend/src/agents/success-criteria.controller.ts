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
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CreateSuccessCriterionDto,
  UpdateSuccessCriterionDto,
} from './dto/success-criterion.dto';
import { SuccessCriteriaService } from './success-criteria.service';

@Controller('agents/:agentId/criteria')
export class SuccessCriteriaController {
  constructor(private readonly criteria: SuccessCriteriaService) {}

  @Get()
  list(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.criteria.list(agentId, userId);
  }

  @Post()
  create(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body() dto: CreateSuccessCriterionDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.criteria.create(agentId, userId, dto);
  }

  @Patch(':id')
  update(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSuccessCriterionDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.criteria.update(agentId, id, userId, dto);
  }

  @Delete(':id')
  remove(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.criteria.remove(agentId, id, userId);
  }
}
