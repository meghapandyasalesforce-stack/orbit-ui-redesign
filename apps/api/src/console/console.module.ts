import { Module } from '@nestjs/common';
import { ConsoleAuthService } from './console-auth.service';
import { ConsoleController } from './console.controller';
import { ConsoleGuard } from './console.guard';
import { ConsoleService } from './console.service';
import { OperatorAdminService } from './operator-admin.service';
import { TenantAdminService } from './tenant-admin.service';

/**
 * The control plane, mounted alongside the tenant API but gated by its own
 * identity. Kept a separate module so it can be split into its own deployment
 * — behind a VPN or an allow-list — without untangling it from the app.
 */
@Module({
  controllers: [ConsoleController],
  providers: [
    ConsoleAuthService,
    ConsoleService,
    TenantAdminService,
    OperatorAdminService,
    ConsoleGuard,
  ],
  exports: [ConsoleAuthService],
})
export class ConsoleModule {}
