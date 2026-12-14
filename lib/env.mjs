// Configuration : variables d'environnement, avec un fichier .env facultatif en local.
// Les variables déjà présentes dans l'environnement gardent la priorité.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..");
// Sur Vercel le disque du projet est en lecture seule : seul /tmp (éphémère) est inscriptible.
export const DATA_DIR = process.env.VERCEL ? "/tmp/plume" : path.join(ROOT, "data");

export function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      const hash = value.search(/\s#/);
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

export const config = {
  get model() {
    return process.env.CLAUDE_MODEL || "claude-opus-5-5";
  },
  get effort() {
    // Sur Vercel (5 min max par requête), "medium" garde de la marge pour la recherche web.
    const fallback = process.env.VERCEL ? "medium" : "high";
    const e = (process.env.CLAUDE_EFFORT || fallback).toLowerCase();
    return ["low", "medium", "high", "xhigh", "max"].includes(e) ? e : fallback;
  },
  get appPassword() {
    return process.env.APP_PASSWORD || "";
  },
  get port() {
    return Number(process.env.PORT) || 3355;
  },
  get host() {
    // Outil personnel : on n'écoute que localhost par défaut.
    return process.env.HOST || "127.0.0.1";
  },
};
