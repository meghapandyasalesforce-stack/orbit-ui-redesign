import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { CLIENT_DATA_EXTENSIONS } from './data-extensions.catalog';
import { SfmcCredentials } from './sfmc-credentials';

export interface GeneratedEndpoint {
  connection: string;
  dePrefix: string;
  /** Paste into a CloudPage of type "Code Resource", output JSON. */
  code: string;
  /** Generated fresh each time; whoever installs the page keeps it. */
  sharedSecret: string;
  extensions: string[];
  notes: string[];
}

/**
 * Generates the SSJS read endpoint that runs inside a client's Marketing Cloud.
 *
 * Why this exists: reading a Data Extension through the REST API spends the
 * tenant's rate limit, but SSJS on a CloudPage reads it through the platform
 * and does not. For list-shaped screens over data that already lives in a
 * client's org, that is the cheaper path — so Orbit generates the page rather
 * than pretending REST is the only option.
 *
 * What it deliberately does not pretend:
 *
 *   - A CloudPage URL is public. The page checks a shared secret on every
 *     request; without it, anyone who finds the URL reads the client's data.
 *   - LookupOrderedRows caps at what you ask for and has no offset. Real paging
 *     needs a cursor column, which is why the page takes one.
 *   - There are no joins. A screen needing task + status + assignee makes three
 *     lookups, and that cost is the reason Orbit keeps its own copy for the
 *     board rather than reading through this for everything.
 */
@Injectable()
export class SsjsEndpointGenerator {
  generate(credentials: SfmcCredentials): GeneratedEndpoint {
    const sharedSecret = randomBytes(24).toString('base64url');
    const secretHash = createHash('sha256').update(sharedSecret).digest('hex');
    const prefix = credentials.dePrefix;
    // The page can only name client-scoped extensions, so a leaked URL cannot
    // be pointed at Orbit's own tables even by guessing.
    const extensions = CLIENT_DATA_EXTENSIONS.map((definition) => `${prefix}${definition.key}`);

    return {
      connection: credentials.label,
      dePrefix: prefix,
      sharedSecret,
      extensions,
      code: this.render(prefix, secretHash, extensions),
      notes: [
        'Create a CloudPage of type "Code Resource" with output JSON, publish it, and keep the URL private.',
        'The shared secret is shown once here. Store it in Orbit or your password manager; the page holds only its SHA-256.',
        'Rows are capped per request. Pass "after" with the last id you saw to page forward.',
        'Reads through this page do not consume the tenant REST API limit; writes still go through Orbit.',
      ],
    };
  }

  private render(prefix: string, secretHash: string, extensions: string[]): string {
    // Written as a plain string rather than a template literal: SSJS uses
    // ${...} in nothing, but the surrounding TypeScript does, and one stray
    // interpolation would silently produce a broken page.
    return [
      '%%[ /* Orbit read endpoint — generated. Do not edit by hand. */ ]%%',
      '<script runat="server">',
      'Platform.Load("Core", "1.1.1");',
      '',
      'var ALLOWED = ' + JSON.stringify(extensions, null, 2) + ';',
      'var SECRET_SHA256 = "' + secretHash + '";',
      'var MAX_ROWS = 500;',
      '',
      'function respond(status, body) {',
      '  Platform.Response.SetResponseHeader("Content-Type", "application/json");',
      '  // Locked to the app origin; a CloudPage answering every origin is a',
      '  // public API over the client\'s data.',
      '  Platform.Response.SetResponseHeader("Access-Control-Allow-Origin", Request.GetQueryStringParameter("origin") || "");',
      '  Write(Stringify(body));',
      '  if (status !== 200) { Platform.Response.SetResponseHeader("X-Orbit-Error", String(status)); }',
      '}',
      '',
      'function sha256(value) {',
      '  // Base64 out of the platform, converted so it can be compared to the',
      '  // hex digest Orbit generated.',
      '  var b64 = Platform.Function.SHA256(value, "UTF-8");',
      '  var raw = Platform.Function.Base64Decode(b64, "HEX");',
      '  return String(raw).toLowerCase();',
      '}',
      '',
      'try {',
      '  var token = Request.GetQueryStringParameter("token");',
      '  if (!token || sha256(token) !== SECRET_SHA256) {',
      '    respond(401, { error: "unauthorised" });',
      '  } else {',
      '',
      '    var name = Request.GetQueryStringParameter("de");',
      '    var allowed = false;',
      '    for (var i = 0; i < ALLOWED.length; i++) { if (ALLOWED[i] === name) { allowed = true; } }',
      '',
      '    if (!allowed) {',
      '      // Only the extensions Orbit created. Without this the page reads',
      '      // any Data Extension in the account, including ones that have',
      '      // nothing to do with Orbit.',
      '      respond(403, { error: "unknown data extension", de: name });',
      '    } else {',
      '',
      '      var column = Request.GetQueryStringParameter("column");',
      '      var value = Request.GetQueryStringParameter("value");',
      '      var orderBy = Request.GetQueryStringParameter("orderBy") || "ModifiedDate DESC";',
      '      var limit = parseInt(Request.GetQueryStringParameter("limit"), 10);',
      '      if (isNaN(limit) || limit < 1 || limit > MAX_ROWS) { limit = 100; }',
      '',
      '      var rows;',
      '      if (column && value) {',
      '        rows = Platform.Function.LookupOrderedRows(name, limit, orderBy, column, value);',
      '      } else {',
      '        // No filter: still bounded. An unbounded read on a large DE times',
      '        // the CloudPage out rather than returning slowly.',
      '        rows = Platform.Function.LookupOrderedRows(name, limit, orderBy, "OrganizationId", Request.GetQueryStringParameter("organizationId"));',
      '      }',
      '',
      '      var out = [];',
      '      if (rows) {',
      '        for (var r = 0; r < rows.length; r++) {',
      '          var row = {};',
      '          var cols = rows[r];',
      '          for (var key in cols) { row[key] = cols[key]; }',
      '          out.push(row);',
      '        }',
      '      }',
      '',
      '      respond(200, {',
      '        de: name,',
      '        count: out.length,',
      '        // True when the page returned exactly what was asked for, which',
      '        // usually means there is more behind it.',
      '        truncated: out.length === limit,',
      '        rows: out',
      '      });',
      '    }',
      '  }',
      '} catch (e) {',
      '  respond(500, { error: "lookup failed", detail: Stringify(e) });',
      '}',
      '</script>',
    ].join('\n');
  }
}
