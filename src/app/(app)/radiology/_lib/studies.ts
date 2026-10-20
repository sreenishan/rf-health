import { asc, eq } from "drizzle-orm";
import { db, service } from "@/lib/db";
import { MODALITIES, RADIOLOGY_STATUS } from "@/lib/constants";
import type { Tone } from "@/components/ui/badge";
import { IMAGING_TESTS, isImaging } from "@/app/(app)/lab/_lib/analytes";

/**
 * The imaging catalogue.
 *
 * Studies are not a separate master — they are the imaging entries of the
 * service master, so a study carries the same rate the bill will charge for it.
 * The modality is resolved from the service name, which keeps the ordering form
 * down to three fields: patient, study, clinical history.
 */

export type Modality = (typeof MODALITIES)[number];
export type RadiologyStage = keyof typeof RADIOLOGY_STATUS;

export const RADIOLOGY_STAGE_TONE: Record<RadiologyStage, Tone> = {
  ordered: "warn",
  performed: "info",
  reported: "ok",
};

export type StudyOption = {
  serviceId: number;
  name: string;
  modality: Modality;
  rate: number;
};

/** Name first — the seeded imaging services are named exactly. */
export function inferModality(name: string): Modality {
  const known = IMAGING_TESTS[name];
  if (known) return known as Modality;

  const n = name.toLowerCase();
  if (/\bmri\b|magnetic resonance/.test(n)) return "MRI";
  if (/\bct\b|computed tomograph/.test(n)) return "CT";
  if (/ultraso|sonograph|\busg\b|doppler/.test(n)) return "Ultrasound";
  if (/echocardio|\becho\b/.test(n)) return "Echo";
  if (/\becg\b|electrocardio/.test(n)) return "ECG";
  return "X-Ray";
}

/**
 * Is this service master entry an imaging study, performed and reported by
 * Radiology rather than the laboratory bench? The service master has no imaging
 * category of its own: the seeded studies sit under Laboratory and are known by
 * name (`IMAGING_TESTS`), and a later Radiology category counts too. One rule
 * for both the radiology desk's study list and the consultant's order routing
 * (`addLabOrder`), so a study can never be offered in one place and routed to
 * the laboratory in the other.
 */
export function isImagingService(s: { name: string; category: string }): boolean {
  return s.category === "Radiology" || isImaging(s.name);
}

/**
 * Everything the department can perform, cheapest first within a modality.
 * Picks up both the imaging entries seeded under Laboratory and anything a
 * later Radiology service category adds, so the form never goes stale.
 */
export async function studyOptions(): Promise<StudyOption[]> {
  const rows = await db
      .select({ id: service.id, name: service.name, category: service.category, rate: service.rate })
      .from(service)
      .orderBy(asc(service.name));

  return rows
    .filter(isImagingService)
    .map((s) => ({
      serviceId: s.id,
      name: s.name,
      modality: inferModality(s.name),
      rate: s.rate,
    }))
    .sort((a, b) => a.modality.localeCompare(b.modality) || a.name.localeCompare(b.name));
}

export async function studyById(serviceId: number): Promise<StudyOption | null> {
  const [s] = await db.select().from(service).where(eq(service.id, serviceId)).limit(1);
  if (!s) return null;
  return { serviceId: s.id, name: s.name, modality: inferModality(s.name), rate: s.rate };
}

/**
 * How the study was actually acquired. Pre-filled on the reporting form from
 * the study itself — a radiologist edits the projection or the slice thickness,
 * they do not retype the sentence for every film.
 */
const TECHNIQUE_BY_STUDY: Record<string, string> = {
  "X-Ray Chest PA View":
    "Digital radiograph of the chest acquired in the postero-anterior projection, erect, in full inspiration.",
  "X-Ray Limb / Joint (AP & Lateral)":
    "Digital radiographs of the affected part acquired in antero-posterior and lateral projections.",
  "Ultrasound Abdomen & Pelvis":
    "Real-time grey-scale ultrasonography of the abdomen and pelvis with a 3.5 MHz curvilinear transducer; colour Doppler applied where indicated. Urinary bladder adequately distended.",
  "CT Brain (Plain)":
    "Axial sections of 5 mm thickness acquired from the skull base to the vertex without intravenous contrast, reconstructed in soft-tissue and bone windows.",
  "Electrocardiogram (ECG)":
    "Twelve-lead resting electrocardiogram recorded at a paper speed of 25 mm/s and a gain of 10 mm/mV.",
  "2D Echocardiography":
    "Transthoracic two-dimensional, M-mode, colour flow and spectral Doppler study in parasternal, apical, subcostal and suprasternal views.",
};

const TECHNIQUE_BY_MODALITY: Record<Modality, string> = {
  "X-Ray": "Digital radiographs acquired in standard projections for the part examined.",
  Ultrasound:
    "Real-time grey-scale ultrasonography performed with a curvilinear transducer; colour Doppler applied where indicated.",
  CT: "Axial sections acquired through the region of interest, reconstructed in soft-tissue and bone windows.",
  MRI: "Multiplanar, multisequence magnetic resonance imaging performed on a 1.5 T scanner.",
  ECG: "Twelve-lead resting electrocardiogram recorded at 25 mm/s and 10 mm/mV.",
  Echo: "Transthoracic two-dimensional, M-mode, colour flow and spectral Doppler study.",
};

export function defaultTechnique(studyName: string, modality: string): string {
  return (
    TECHNIQUE_BY_STUDY[studyName] ??
    TECHNIQUE_BY_MODALITY[modality as Modality] ??
    TECHNIQUE_BY_MODALITY["X-Ray"]
  );
}

/**
 * The structures a report of this study walks through, shown as the
 * placeholder in the findings box (UI-03): a prompt naming what to describe,
 * never a sentence a report could contain, so an empty box can never pass for
 * a written (or a normal) report. Never stored.
 */
const FINDINGS_PROMPT_BY_STUDY: Record<string, string> = {
  "X-Ray Chest PA View": "Lungs · Heart and mediastinum · Pleura · Diaphragm · Bones and soft tissues",
  "X-Ray Limb / Joint (AP & Lateral)": "Alignment · Bones · Joint spaces · Soft tissues",
  "Ultrasound Abdomen & Pelvis":
    "Liver · Gall bladder and bile ducts · Pancreas · Spleen · Kidneys · Urinary bladder · Pelvic organs · Free fluid",
  "CT Brain (Plain)": "Brain parenchyma · Ventricles and cisterns · Midline · Skull and scalp · Sinuses and mastoids",
};

const FINDINGS_PROMPT: Record<Modality, string> = {
  "X-Ray": "Each structure in the part examined: alignment · bones · joints · soft tissues",
  Ultrasound: "Each organ examined in turn: size · echotexture · focal lesions · free fluid",
  CT: "Each structure in the region examined: density · lesions · bones · soft tissues",
  MRI: "Each structure on each sequence: signal · enhancement · diffusion · marrow",
  ECG: "Rhythm and rate · Axis · PR, QRS and QTc intervals · ST segments and T waves",
  Echo: "Chambers · Wall motion · LV ejection fraction · Valves · Pericardium",
};

export function findingsHint(studyName: string, modality: string): string {
  return FINDINGS_PROMPT_BY_STUDY[studyName] ?? FINDINGS_PROMPT[modality as Modality] ?? FINDINGS_PROMPT["X-Ray"];
}

/** The impression box's prompt: what it is for, not what it might say. */
export const IMPRESSION_HINT = "One-line conclusion the ward will act on";

/** Under the pre-filled Technique: it is the standard one, to check against the study actually done. */
export const TECHNIQUE_HINT =
  "Standard technique for this study. Edit it if the study was done differently (portable, supine, AP).";
