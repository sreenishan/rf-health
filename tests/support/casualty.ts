import { expect, type Locator } from "@playwright/test";

/**
 * The casualty intake's choices that start empty since D-35 (owner decision C)
 * and CR-P1: the receiving consultant and the arrival mode. The acuity and the
 * presenting complaint stay the caller's, as they always were.
 *
 * The consultant is a radio input of the arrival form, chosen on the page (no
 * reload): by default the first one on screen ("All departments" shows every
 * department), or the one whose card shows `consultant` (its name). The arrival
 * mode defaults to the first on the list, Walk-in, chosen deliberately.
 *
 * `form` is the arrival form: `page.locator('form:has(input[name="level"])')`.
 * Returns the name of the consultant chosen.
 */
export async function chooseReceiverAndMode(
  form: Locator,
  { consultant, mode = "Walk-in" }: { consultant?: string; mode?: string } = {}
): Promise<string> {
  const card = consultant
    ? form.locator('label:has(input[name="consultantId"])').filter({ hasText: consultant }).first()
    : form.locator('label:visible:has(input[name="consultantId"])').first();
  await card.click();
  await expect(card.locator('input[name="consultantId"]')).toBeChecked();
  const name = (await card.locator("[data-consultant-name]").innerText()).trim();
  await form.locator('select[name="arrivalMode"]').selectOption(mode);
  return name;
}
