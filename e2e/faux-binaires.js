// Faux `claude` et faux `opencode` des tests et des captures du guide : des dossiers à mettre en tête du `PATH` de Yaide.
// Sans dépendance à Playwright (les tests unitaires importent les captures). Réexportés par `aides.js`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Dossier d'un faux `claude` pour le `PATH` de Yaide : `script` (par défaut, un shell). */
export function fauxClaude(script = "exec /bin/sh") {
  const bin = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "faux-claude-"));
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
}

/** Dossier d'un faux `opencode` (`tests/faux-opencode.mjs`) qui rejoue `scenario` ; ses sessions vivent dans `etat.json` de ce dossier. */
export function fauxOpencode(scenario = "texte") {
  const bin = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "faux-opencode-"));
  const faux = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tests", "faux-opencode.mjs");
  const script = `#!/bin/sh
export FAUX_OPENCODE_ETAT='${bin}/etat.json' FAUX_OPENCODE_SCENARIO='${scenario}' FAUX_OPENCODE_TEMOIN='${bin}/temoin'
exec '${process.execPath}' '${faux}' "$@"
`;
  fs.writeFileSync(path.join(bin, "opencode"), script, { mode: 0o755 });
  return bin;
}
