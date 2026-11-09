import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { OperatorIdentity } from './console-auth.service';

export const CurrentOperator = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): OperatorIdentity =>
    ctx.switchToHttp().getRequest<{ operator: OperatorIdentity }>().operator,
);
