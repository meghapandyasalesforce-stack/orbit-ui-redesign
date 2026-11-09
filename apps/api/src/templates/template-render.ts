import { BadRequestException } from '@nestjs/common';

/** Every variable name that appears in a template body. */
export function extractVariables(...sources: (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const source of sources) {
    if (!source) continue;
    for (const match of source.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) found.add(match[1]);
  }
  return [...found];
}

/**
 * Substitutes {{Variable}} placeholders.
 *
 * `strict` is the important half. A missing variable renders as an empty
 * string, which turns "Hi {{FirstName}}," into "Hi ," — a message that is worse
 * than not sending at all, and one nobody notices until a customer replies
 * asking who they are. So a real send validates first and refuses; only the
 * preview renders leniently, and it marks what is missing.
 */
export function render(
  template: string,
  values: Record<string, unknown>,
  options: { strict?: boolean } = {},
): { text: string; missing: string[] } {
  const missing: string[] = [];

  const text = template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined || value === null || value === '') {
      missing.push(name);
      return options.strict ? `{{${name}}}` : '';
    }
    return escapeHtml(String(value));
  });

  return { text, missing: [...new Set(missing)] };
}

export function renderOrThrow(template: string, values: Record<string, unknown>): string {
  const { text, missing } = render(template, values);
  if (missing.length > 0) {
    throw new BadRequestException(
      `These personalisation variables have no value: ${missing.join(', ')}`,
    );
  }
  return text;
}

/**
 * WhatsApp templates use positional variables ({{1}}, {{2}}) and Meta rejects a
 * send whose parameter count does not match the approved body exactly — so the
 * count is checked here rather than discovered at the API.
 */
export function renderWhatsAppBody(
  body: string,
  variables: string[],
): { text: string; expected: number } {
  const expected = new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;

  if (variables.length !== expected) {
    throw new BadRequestException(
      `This template takes ${expected} variable${expected === 1 ? '' : 's'}, but ${variables.length} ${
        variables.length === 1 ? 'was' : 'were'
      } supplied`,
    );
  }

  const text = body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, index: string) => {
    const value = variables[Number(index) - 1];
    return value ?? '';
  });

  return { text, expected };
}

/** Plain-text summary for lists and timelines. */
export function preview(html: string, length = 160): string {
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/**
 * Escapes values substituted into HTML.
 *
 * The values come from contact records and task titles, both of which are user
 * input. Without this, a contact named `<script>` would execute in whatever
 * inbox rendered the message.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
