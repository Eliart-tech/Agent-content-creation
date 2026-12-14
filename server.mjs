// Serveur local. Démarrage : npm start, puis http://127.0.0.1:3355
// En ligne, Vercel sert public/ en statique et api/index.js pour l'API.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { loadEnv, config, ROOT } from "./lib/env.mjs";
import { hasApiKey } from "./lib/claude.mjs";
import { handleApi } from "./lib/app.mjs";
import { storageKind } from "./lib/store.mjs";

loadEnv();

const PUBLIC_DIR = path.join(ROOT, "public");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const rel = path.normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    return res.end("Introuvable");
  }
  res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream" });
  res.end(fs.readFileSync(full));
}

const server = http.createServer((req, res) => (req.url.startsWith("/api/") ? handleApi(req, res) : serveStatic(req, res)));
// Recherche web puis rédaction : plusieurs minutes possibles.
server.requestTimeout = 10 * 60 * 1000;
server.headersTimeout = 65 * 1000;

server.listen(config.port, config.host, () => {
  console.log(`Plume : http://${config.host}:${config.port}`);
  console.log(`Modèle : ${config.model} (effort ${config.effort}) · Stockage : ${storageKind()}`);
  if (!hasApiKey()) console.log("⚠ ANTHROPIC_API_KEY absente : copie .env.example vers .env et renseigne ta clé.");
});
