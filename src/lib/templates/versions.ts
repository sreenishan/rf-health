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
  "general-medicine": {
    1: "4581e3af5f9401d9617c5ee6ddf8b73032fbf8499a7fe772f47e563b3a78b61f",
    // Phase 3: general and systemic examination extended (draft, for review by a physician).
    2: "bc3068ed8caf228b61fd24fe32e1d585e432c5ccc46ed433af7a5b1a9f4a2d64",
  },
  orthopaedics: {
    1: "a023e7d011c504e1b3a992712c9a3bea4746972a3bf52c5f6f6e3380fd8ad9bd",
    // Phase 3: range of motion by joint, MRC power, neurovascular status, fracture classification, implant and physiotherapy plans.
    2: "fdcfce1f1f0cfe7ae88ddb8e1e1136ce99a55f1f6196154a281d728d7b572885",
  },
  "obstetrics-gynaecology": {
    1: "7d372b20ee2002609baa3433cda0f5911bcdfe5827e26fd35153481f88e57f2e",
    // Phase 3: G/P/A/L as numbers, menstrual history, an antenatal visit block, risk factors.
    2: "1a9ca2e7f1b3b23ec134322e7c56663300afcc4ebdc3e423826755466c337f0d",
  },
  paediatrics: {
    1: "737cffebd283e2372b591096a3fb8d4c0ebb0cb5e45ff03e4a530a72d65ce948",
    // Phase 3: birth weight, gestation at birth, milestones, immunisation details, feeding; growth ranges.
    2: "cabfd7f593ee36e1c90b01b3bb10ca757e2e26ede1bc343b18382539f1e55a08",
  },
  // Phase 3: new, a draft for review by an ophthalmologist.
  ophthalmology: { 1: "695deb642a9bd32bec05924eb38aedee8fc9698e6eaf03c4f08c4c2c4d0b497b" },
  // Owner request, 30 Nov 2026 (migration 0036): new, drafts for review by a consultant of each specialty.
  cardiology: { 1: "120c3a17e5fb126bfbb026fd91b5766b1d0e3ff25b9985eb218a49cf0844ead6" },
  ent: { 1: "26ea9637f9125835c421e8bf23ca47ef51230c2215415f22f4d4c9fa98b0058d" },
  "general-surgery": { 1: "70bbe5d7adf6aa882f8709b0bc8a5a3699615931c9db5b30160a4945c5d9e1d9" },
  dermatology: { 1: "d73295c5772c9fb05a42b36c17e95bccb2de04a035c7e558070bcee8aa8bde7d" },
  "discharge-summary": { 1: "9a8e6769c4bfdf057dfdf7671114b3a9f07ec1bad684fdbf629b4200bc719722" },
};
