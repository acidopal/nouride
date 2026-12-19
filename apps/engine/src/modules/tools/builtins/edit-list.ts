/**
 * The changes an `edit` call asks for, checked before anything touches the file: one as `old_string` and
 * `new_string`, or several as `edits`.
 *
 * Pure, and apart from the tool for that reason: every refusal here is a sentence the model reads and
 * corrects from, and it can be tested without a workspace on disk.
 */

export interface ParsedEdit {
  oldString: string;
  newString: string;
  replaceAll: boolean;
}

/** Beyond this it is a rewrite, and `write` describes a rewrite better than a list of replacements. */
const MAX_EDITS = 50;

/** Whether a string argument says something: a model that fills every key sends `""` for the ones it does not use. */
const said = (value: unknown): boolean => value !== undefined && value !== null && value !== "";

/**
 * What a call asks for. `several` is the `edits` form: its refusals are numbered and say nothing was written, which a
 * single change has no need of.
 */
export function editsAsked(args: Record<string, unknown>): { list: ParsedEdit[]; several: boolean } | { error: string } {
  const one = said(args.old_string) || said(args.new_string);
  const listed = Array.isArray(args.edits) ? args.edits.length > 0 : said(args.edits);
  if (one && listed) {
    return { error: "One change goes in `old_string` and `new_string`, several go in `edits`: send one of the two, not both. Nothing was written." };
  }
  if (listed || (!one && args.edits !== undefined)) {
    const parsed = parseEdits(args.edits);
    return "error" in parsed ? parsed : { list: parsed.list, several: true };
  }
  if (typeof args.old_string !== "string" || typeof args.new_string !== "string") {
    return { error: "`old_string` and `new_string` must both be strings (or send several changes as `edits`)." };
  }
  if (args.old_string === args.new_string) {
    return { error: "`old_string` and `new_string` are identical, so there is nothing to do." };
  }
  return { list: [{ oldString: args.old_string, newString: args.new_string, replaceAll: args.replace_all === true }], several: false };
}

function parseEdits(raw: unknown): { list: ParsedEdit[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: "`edits` must be a non-empty array." };
  }
  if (raw.length > MAX_EDITS) {
    return { error: `At most ${MAX_EDITS} edits at once. Past that, write the file.` };
  }

  const list: ParsedEdit[] = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== "object" || entry === null) {
      return { error: `Edit ${index + 1} must be an object.` };
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.old_string !== "string" || typeof record.new_string !== "string") {
      return { error: `Edit ${index + 1}: \`old_string\` and \`new_string\` must both be strings.` };
    }
    if (record.old_string === record.new_string) {
      return { error: `Edit ${index + 1}: the two strings are identical, so there is nothing to do.` };
    }
    list.push({
      oldString: record.old_string,
      newString: record.new_string,
      replaceAll: record.replace_all === true,
    });
  }
  return { list };
}
