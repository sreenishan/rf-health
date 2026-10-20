/**
 * Placeholder style for a prompt in an empty clinical or recorded-once field
 * (UI-03): italic, so an empty box can never be read as a value already
 * recorded, in the field's own placeholder colour (ink-3, which keeps AA
 * contrast on white; a lighter tint fell below it). Passed at the call site
 * through `className` (Input and Textarea forward it), so the shared field
 * style stays as it is.
 *
 * The rule it serves (docs/CONVENTIONS.md): a placeholder never shows a value
 * that could be read as data. Units go in the label, formats in the hint, and
 * what is left as a placeholder is an instruction with no clinical content.
 */
export const PROMPT_PLACEHOLDER = "placeholder:italic placeholder:text-ink-3";
