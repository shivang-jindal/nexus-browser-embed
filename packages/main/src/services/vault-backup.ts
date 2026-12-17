import fs from "node:fs/promises";

/**
 * Reading a vault export back off disk.
 *
 * `vault:export` writes a file and returns its path; `vault:import` therefore
 * takes a PATH. It used to hand that path to the importer as though it were the
 * file's contents, so every restore failed with a JSON parse error on the path
 * string itself. Reading the file - and refusing a file that is not a Nexus
 * export with a sentence a person can act on - is the missing step.
 */
export async function readVaultExportFile(file: string): Promise<string> {
  const text = await fs.readFile(file, "utf8");

  let parsed: { format?: unknown };
  try {
    parsed = JSON.parse(text) as { format?: unknown };
  } catch {
    throw new Error(`That file is not a Nexus vault export (not JSON): ${file}`);
  }
  if (parsed.format !== "nexus-vault") {
    throw new Error(`That file is not a Nexus vault export: ${file}`);
  }
  return text;
}
