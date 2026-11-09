import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateSprintDto } from './create-sprint.dto';

export class UpdateSprintDto extends PartialType(OmitType(CreateSprintDto, ['projectId'] as const)) {}
