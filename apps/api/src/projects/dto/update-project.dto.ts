import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateProjectDto } from './create-project.dto';

/**
 * The key is missing on purpose. Changing it would orphan every issue key
 * already printed in a customer email, a commit message or a stand-up note.
 */
export class UpdateProjectDto extends PartialType(OmitType(CreateProjectDto, ['key'] as const)) {}
