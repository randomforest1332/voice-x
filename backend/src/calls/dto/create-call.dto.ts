import { IsUUID } from 'class-validator';

export class CreateCallDto {
  @IsUUID()
  agentId!: string;
}
