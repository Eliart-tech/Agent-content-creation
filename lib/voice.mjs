// La voix de l'auteur (son skill de rédaction). Elle reste privée : elle vient des réglages
// (onglet « Voix »), sinon de voice/voix.md en local (ignoré par git), sinon de l'exemple.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./env.mjs";
import { readSettings } from "./store.mjs";

export const DEFAULT_VEILLE =
  "Actualité de l'IA pour les entreprises : annonces produit, études chiffrées, résultats financiers, cas concrets d'intégration.";

const read = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

export async function loadVoice() {
  const s = await readSettings();
  const base = { pairs: Array.isArray(s.pairs) ? s.pairs : [], veille: s.veille || DEFAULT_VEILLE };
  if (s.voice?.trim()) return { ...base, text: s.voice, source: "reglages" };
  const local = read(path.join(ROOT, "voice", "voix.md"));
  if (local.trim()) return { ...base, text: local, source: "fichier" };
  return { ...base, text: read(path.join(ROOT, "voice", "voix.example.md")), source: "exemple" };
}
