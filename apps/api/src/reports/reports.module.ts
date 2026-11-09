import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// ProjectsModule supplies ProjectScopeService: every report is filtered to the
// projects the caller may read, not just to their tenant.
@Module({
  imports: [ProjectsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
