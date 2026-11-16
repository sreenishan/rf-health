/**
 * The content hash of every version of every clinical template (Specialty EMR
 * Phase 1). Generated from the template's canonical JSON (`templateHash` in
 * ./version); checked when the registry loads, so a template whose content
 * changed without a version bump fails loudly.
 *
 * To change a template: bump its "version", then add the new version's hash
 * here (the load error names it). Never edit or remove an earlier entry: a
 * note signed in that version keeps its definition in the database
 * (clinical_template_version), and this list is the history of what each
 * version was.
 */
export const TEMPLATE_VERSION_HASHES: Record<string, Record<number, string>> = {
  "general-consultation": { 1: "76826267a0018251be3cc8f237faa1fea74c2b68d66f6fcab98b4a4280d8836e" },
  "general-medicine": { 1: "4581e3af5f9401d9617c5ee6ddf8b73032fbf8499a7fe772f47e563b3a78b61f" },
  orthopaedics: { 1: "a023e7d011c504e1b3a992712c9a3bea4746972a3bf52c5f6f6e3380fd8ad9bd" },
  "obstetrics-gynaecology": { 1: "7d372b20ee2002609baa3433cda0f5911bcdfe5827e26fd35153481f88e57f2e" },
  paediatrics: { 1: "737cffebd283e2372b591096a3fb8d4c0ebb0cb5e45ff03e4a530a72d65ce948" },
  "discharge-summary": { 1: "9a8e6769c4bfdf057dfdf7671114b3a9f07ec1bad684fdbf629b4200bc719722" },
};
