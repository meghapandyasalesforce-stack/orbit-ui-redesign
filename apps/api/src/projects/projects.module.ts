import { Global, Module } from '@nestjs/common';
import { ProjectScopeService } from './project-scope.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/**
 * Global because project visibility is a cross-cutting concern: tasks, the
 * plan, search, reports and the communication hub all have to apply the same
 * rule, and a filter that one module forgets to import is a data leak.
 */
@Global()
@Module({
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectScopeService],
  exports: [ProjectsService, ProjectScopeService],
})
export class ProjectsModule {}
