/**
 * Enter never submits this form (owner decision, 20 Oct 2026).
 *
 * Pressing Enter in a one-line field (an `<input>` of type text, number, date,
 * time and the like) submits its form by pressing the form's default button:
 * its first submit button in tree order. On a form whose buttons decide
 * something (Approve in Full, Record Settlement, Confirm Admission, Close
 * Visit, Issue...) that turns a key pressed while typing an amount or a note
 * into the decision, often not even the one the user meant: Enter after a
 * partial amount approved the whole estimate.
 *
 * This is that default button, disabled and out of sight. The HTML spec
 * blocks implicit submission when the default button is disabled, so Enter in
 * a field sends nothing, while a click on any real button submits exactly as
 * before (validation, `name`/`value`, `formAction` and `formNoValidate`
 * included). Enter in a box (a textarea) still starts a new line, and Enter on
 * a focused button still presses it.
 *
 * Not covered: Enter on a focused radio button or checkbox. Chromium does not
 * treat those as one-line fields; it presses the first submit button that is
 * NOT disabled, past this one (checked 20 Oct 2026 in the headless shell the
 * tests use). Stopping that needs a keydown handler, i.e. client JavaScript.
 *
 * Put it FIRST in the form, before any other submit button: only the first
 * submit button is the default one. tests/no-implicit-submit.spec.ts holds
 * every consequential form to that.
 */
export function NoImplicitSubmit() {
  return <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />;
}
