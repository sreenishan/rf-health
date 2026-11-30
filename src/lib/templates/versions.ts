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
  pulmonology: { 1: "fa0bd2c1de5f14469e9e6d166b3dd6eea4858a29d0d08add295308ef2828be1a" },
  endocrinology: { 1: "398fef58c8c288ef07a1908f52117298710f6462ef7266dc9233741481c7a88e" },
  rheumatology: { 1: "11d341a1dacdb4bb7e0f45ac9cfaa1356192b06347fc03b753e4e927e336e722" },
  "medical-oncology": { 1: "0d6b207f15a86ea3d639f66b998547e2d619a8919a1a828fbd7d55b6f07c3871" },
  psychiatry: { 1: "e117f0a6e78cb942a4f4a195087b28dc86e90ab3b117d715fe6ef4b563763dd6" },
  urology: { 1: "78ee7eb4f6b7c0c76a816d21f799338eb18dacd4aaf1948c1d671d8c7ef177d5" },
  dental: { 1: "995e9a0a6d543689e4dc21efaf7095b8495db04623ad4bc26000b8a92a2ea1a1" },
  anaesthesiology: { 1: "b18d1ac874903c5e36b9c8c2f9e4482aed098f9ce762c4db78ad3d62042dd31b" },
  physiotherapy: { 1: "b3f61251caa9fbac5cb0831dd6989dafc61a749c1adc432fee9ea4f4006f002f" },
  "discharge-summary": { 1: "9a8e6769c4bfdf057dfdf7671114b3a9f07ec1bad684fdbf629b4200bc719722" },
};
