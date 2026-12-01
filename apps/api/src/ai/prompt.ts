/** Longest name passed to the model (students' names come from a hostile email header). */
const MAX_NAME_LENGTH = 100;

/**
 * Makes a display name safe to put inside a prompt's tags: no control characters or angle
 * brackets (can't close a tag), whitespace collapsed, capped. An email address (the intake's
 * fallback when the sender gave no name) counts as no name.
 */
export function promptName(name: string): string {
  const clean = name
    .replace(/[\p{Cc}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return clean.includes('@') ? '' : clean;
}

/**
 * Escapes free text (subjects, email bodies) for a prompt's tags: `<` / `>` become `&lt;` /
 * `&gt;`, so hostile text can't close a tag or open a fake one. `&` is escaped first so the
 * result stays unambiguous.
 */
export function promptText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
