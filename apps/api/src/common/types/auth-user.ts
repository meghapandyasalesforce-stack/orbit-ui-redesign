import { UserRole } from '@prisma/client';

/** Decoded access-token identity attached to every authenticated request. */
export interface AuthUser {
  userId: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
}

/** JWT claims layout. Kept short to keep the token small. */
export interface AccessTokenPayload {
  sub: string;
  org: string;
  nam: string;
  eml: string;
  rol: UserRole;
  prm: string[];
}
