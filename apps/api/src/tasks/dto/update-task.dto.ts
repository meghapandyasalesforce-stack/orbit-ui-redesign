import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateTaskDto } from './create-task.dto';

/** projectId is fixed: moving an issue between projects would change its key. */
export class UpdateTaskDto extends PartialType(OmitType(CreateTaskDto, ['projectId'] as const)) {}
