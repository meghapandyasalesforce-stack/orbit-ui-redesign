import { SetMetadata } from '@nestjs/common';

export const IS_CONSOLE_KEY = 'isConsoleRoute';

/**
 * Marks a controller as belonging to the operator control plane.
 *
 * The tenant JWT guard runs globally, so without this it would reject an
 * operator token before ConsoleGuard ever saw it. Metadata rather than a path
 * prefix check: moving the console behind a different route should not silently
 * turn its authentication off.
 */
export const ConsoleRoute = () => SetMetadata(IS_CONSOLE_KEY, true);
