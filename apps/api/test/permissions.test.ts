import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PERMISSIONS, ROLE_PERMISSIONS, permissionsFor } from '../src/auth/rbac/permissions.catalog.ts';

describe('permission catalogue', () => {
  it('grants an admin everything', () => {
    assert.equal(permissionsFor('ADMIN').length, Object.keys(PERMISSIONS).length);
  });

  it('gives a viewer read access and nothing that writes', () => {
    const viewer = permissionsFor('VIEWER');
    assert.ok(viewer.includes('tasks.read'));
    assert.ok(!viewer.some((permission) => /manage|send|delete|import|export/.test(permission)));
  });

  /** A developer works on tasks; they do not message customers. */
  it('keeps sending away from developers', () => {
    const developer = permissionsFor('DEVELOPER');
    assert.ok(developer.includes('tasks.manage'));
    assert.ok(!developer.includes('comms.send.email'));
    assert.ok(!developer.includes('comms.send.whatsapp'));
  });

  /** An agent replies one to one; only marketing can reach a whole list. */
  it('reserves bulk send for marketing and admins', () => {
    assert.ok(permissionsFor('AGENT').includes('comms.send.email'));
    assert.ok(!permissionsFor('AGENT').includes('comms.send.bulk'));
    assert.ok(permissionsFor('MARKETING').includes('comms.send.bulk'));
  });

  it('keeps integration credentials to admins', () => {
    for (const role of ['DEVELOPER', 'AGENT', 'MARKETING', 'PROJECT_MANAGER', 'TEAM_LEAD', 'VIEWER'] as const) {
      assert.ok(!permissionsFor(role).includes('integrations.manage'), `${role} should not configure integrations`);
    }
  });

  it('references only permissions that exist', () => {
    const known = new Set(Object.keys(PERMISSIONS));
    for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
      for (const permission of permissions) {
        assert.ok(known.has(permission), `${role} references unknown permission ${permission}`);
      }
    }
  });

  it('hands out no duplicates', () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
      const permissions = permissionsFor(role);
      assert.equal(new Set(permissions).size, permissions.length, `${role} has duplicates`);
    }
  });
});
