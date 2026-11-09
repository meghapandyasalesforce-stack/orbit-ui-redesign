/**
 * Only what the mapping below needs. Structural rather than an import of
 * `DeDefinition`, so this module has no imports at all and the type-stripping
 * test runner can load it directly.
 */
interface FieldNames {
  fields: { name: string }[];
}

export type DeRow = Record<string, string | number | boolean | Date | null | undefined>;

/**
 * Puts the catalogue's field casing back on a row read from a Data Extension.
 *
 * A live tenant returns every column name lower-cased — `emailaddress`, not
 * `EmailAddress` — while the write side accepts and echoes the declared casing.
 * Verified against a real Marketing Cloud account: a contact written as
 * `EmailAddress` reads back as `emailaddress`. So a caller reading the field by
 * its real name gets `undefined` from a real tenant and the right value from
 * the mock, which is the worst shape a bug can have — invisible in tests, wrong
 * in production.
 *
 * Unknown columns are passed through untouched: a client who added their own
 * field to one of Orbit's extensions should still see it.
 *
 * This lives outside the service so it can be unit-tested — the test runner
 * strips types rather than compiling, and cannot load a file with constructor
 * parameter properties in it.
 */
export function restoreFieldCase(definition: FieldNames | undefined, row: DeRow): DeRow {
  if (!definition) return row;

  const byLowerName = new Map(definition.fields.map((field) => [field.name.toLowerCase(), field.name]));
  const restored: DeRow = {};
  for (const [name, value] of Object.entries(row)) {
    restored[byLowerName.get(name.toLowerCase()) ?? name] = value;
  }
  return restored;
}
