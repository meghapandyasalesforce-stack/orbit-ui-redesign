import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractVariables,
  preview,
  render,
  renderOrThrow,
  renderWhatsAppBody,
} from '../src/templates/template-render.ts';

describe('extractVariables', () => {
  it('finds every placeholder across subject and body', () => {
    const found = extractVariables('Hi {{FirstName}}', '<p>{{TaskId}} — {{TaskTitle}}</p>');
    assert.deepEqual(found.sort(), ['FirstName', 'TaskId', 'TaskTitle']);
  });

  it('tolerates whitespace inside the braces', () => {
    assert.deepEqual(extractVariables('{{ FirstName }}'), ['FirstName']);
  });
});

describe('render', () => {
  it('substitutes values', () => {
    const { text, missing } = render('Hi {{FirstName}}', { FirstName: 'Ananya' });
    assert.equal(text, 'Hi Ananya');
    assert.deepEqual(missing, []);
  });

  it('reports variables with no value instead of silently emptying them', () => {
    const { missing } = render('Hi {{FirstName}}, about {{TaskId}}', { FirstName: 'Ananya' });
    assert.deepEqual(missing, ['TaskId']);
  });

  /** The failure this guards: "Hi ," reaching a customer. */
  it('refuses to render a message with an unfilled variable', () => {
    assert.throws(() => renderOrThrow('Hi {{FirstName}},', {}), /FirstName/);
  });

  it('escapes values so a contact name cannot inject markup', () => {
    const { text } = render('Hi {{FirstName}}', { FirstName: '<script>alert(1)</script>' });
    assert.ok(!text.includes('<script>'));
    assert.ok(text.includes('&lt;script&gt;'));
  });
});

describe('renderWhatsAppBody', () => {
  it('fills positional variables', () => {
    const { text } = renderWhatsAppBody('Hello {{1}}, order {{2}} shipped', ['Ananya', 'FNP-88213']);
    assert.equal(text, 'Hello Ananya, order FNP-88213 shipped');
  });

  /** Meta rejects a parameter-count mismatch, so it is caught before the call. */
  it('rejects the wrong number of variables', () => {
    assert.throws(() => renderWhatsAppBody('Hello {{1}}, order {{2}}', ['Ananya']), /takes 2/);
  });
});

describe('preview', () => {
  it('strips markup and truncates', () => {
    const text = preview('<p>Hello <strong>there</strong></p>', 20);
    assert.ok(!text.includes('<'));
    assert.ok(text.length <= 20);
  });
});
