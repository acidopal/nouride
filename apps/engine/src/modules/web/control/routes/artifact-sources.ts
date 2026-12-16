/**
 * The data behind an artifact's page, for its Sources panel, read as the agent by whoever may open the page
 * (`artifact-place.ts`); a viewer reads it too, and nothing here writes:
 *
 *   GET /artifacts/sources?agent=&path=                  `sources.json` beside the page, its problems said
 *   GET /artifacts/sources/rows?agent=&path=&file=       the first rows of one data file that `sources.json` lists
 *
 * A stored secret is hidden in every string answered, as in the files the dashboard opens. A data file is read whole
 * (up to `FILE_MAX`) to count its rows and answers 200 of them: the page never loads a file whole.
 */

import type { ArtifactSourceRows, ArtifactSources } from "@nouride/wire";
import type { ControlApp, ControlDeps } from "../types.ts";
import { artifactPlace } from "../artifact-place.ts";
import { agentFolder, FILE_MAX } from "../artifact-folder.ts";
import { dataPath, readSources } from "../artifact-sources.ts";
import { csvTable, jsonTable } from "../artifact-table.ts";
import { hidden } from "./system-files.ts";

/** The most rows one answer carries. */
const ROWS_SHOWN = 200;

export function registerArtifactSourcesRoutes(control: ControlApp, deps: ControlDeps): void {
  const mask = (words: string) => hidden(words, deps.secrets.knownValues());
  const placeOf = (c: { get(key: "principal"): Parameters<typeof artifactPlace>[1] }, agent: unknown, path: unknown) => artifactPlace(deps, c.get("principal"), String(agent ?? ""), String(path ?? ""));
  const refused = (plain: string) => ({ error: plain, plain });

  control.get("/artifacts/sources", async (c) => {
    const place = placeOf(c, c.req.query("agent"), c.req.query("path"));
    if (!place.ok) return c.json(refused(place.plain), place.status);
    const sources = await readSources(place, mask);
    if (!sources) return c.json(refused("This artifact names no sources."), 404);
    return c.json(sources satisfies ArtifactSources);
  });

  control.get("/artifacts/sources/rows", async (c) => {
    const place = placeOf(c, c.req.query("agent"), c.req.query("path"));
    if (!place.ok) return c.json(refused(place.plain), place.status);
    const file = c.req.query("file") ?? "";
    const sources = await readSources(place, (words) => words);
    if (!sources) return c.json(refused("This artifact names no sources."), 404);
    // Only what `sources.json` lists, and only where its path is a plain one in data/: the file is never a way to the folder.
    if (dataPath(file) !== null || !sources.files.some((one) => one.path === file)) return c.json(refused("That file is not one this artifact lists as a source."), 403);
    const read = await agentFolder(place).read(file.split("/"), FILE_MAX);
    if (!("bytes" in read)) return c.json(refused(read.why === "too-large" ? "That file is larger than 25 MB, the most a file of an artifact may be." : "That file is not in the artifact's folder."), read.why === "too-large" ? 413 : 404);
    const words = new TextDecoder("utf-8", { fatal: false }).decode(read.bytes);
    const table = /\.csv$/i.test(file) ? csvTable(words) : jsonTable(words);
    if ("problem" in table) return c.json(refused(`${file}: ${table.problem}`), 422);
    const rows = table.rows.slice(0, ROWS_SHOWN).map((row) => row.map(mask));
    return c.json({ columns: table.columns.map(mask), rows, total: table.rows.length, shown: rows.length } satisfies ArtifactSourceRows);
  });
}
