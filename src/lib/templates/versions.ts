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
  cardiology: { 1: "a1dddcbc8d77e5b4ae8a8be63bcc08bba8e271fb852e18f5de5bd1d2a86c4a99" },
  ent: { 1: "7bbfea0feb56215fa8f9d779b33170b74fc4012fa06543450de010be2741c399" },
  "general-surgery": { 1: "cd63d4940a21ef606fcf2172b6353a3959fa53e1682b05b7abf2ea0feec8ba35" },
  dermatology: { 1: "2c45a17fe55c7013c66979d2fad0a7544f147d3b021cff4828d764ad576a6b20" },
  // Owner request, 30 Nov 2026 (migration 0037): new, drafts for review by a consultant of each specialty.
  neurology: { 1: "8d7c39183459acbef294a92a46663848f5692f3e56607ba91bf45a8bd96b662c" },
  nephrology: { 1: "ef8cc4d1f43a3f9b7cb7dd3baa1e1c83d58a38b8cb3073606b993c6c93c51b26" },
  gastroenterology: { 1: "a137974f9f275a4efc2e6c509bd04ffe53e121cdf9d2a865940be1192561e69d" },
  pulmonology: { 1: "3c1be16de158fa3c7319560932c306298af9c9e591ed1a229cf679b06a0ea9be" },
  endocrinology: { 1: "b9d1ae878acf48e362e0e4aa2c3b41ed42ca5e48befdc5f6e52ea660cc709507" },
  rheumatology: { 1: "11d341a1dacdb4bb7e0f45ac9cfaa1356192b06347fc03b753e4e927e336e722" },
  "medical-oncology": { 1: "d346a62175a6e88fdd03dcc42501710c6eec3d2a1dcaa60967c8e3df4cba89d9" },
  psychiatry: { 1: "ef3acccc900418580eb37dad4468ba3816cc0d353e969304d443699e6c24ba20" },
  urology: { 1: "56e0cab52afceb04beb07709e9451e522af06d9e2241ada5cae6c29a0f7a9a84" },
  dental: { 1: "38a59e297945c0f63ddc0023f433c5197d2c04e9c2fa056b889fee4f514ad386" },
  anaesthesiology: { 1: "0225d403ac367796c253798fb748c2ff9bfc1678337d666eb19ca0d8d4bcb224" },
  physiotherapy: { 1: "4c575462c614d33df58722d14d6278ca1cdfad4bcd66c77543cad35d3c25174a" },
  "discharge-summary": { 1: "9a8e6769c4bfdf057dfdf7671114b3a9f07ec1bad684fdbf629b4200bc719722" },
};
