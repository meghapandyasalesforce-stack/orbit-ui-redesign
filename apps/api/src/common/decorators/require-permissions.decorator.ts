import { SetMetadata } from '@nestjs/common';
import { PermissionKey } from '../../auth/rbac/permissions.catalog';

export const PERMISSIONS_KEY = 'requiredPermissions';

/** Declares the permissions a route requires; enforced by PermissionsGuard. */
export const RequirePermissions = (...permissions: PermissionKey[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
