// Persistance (outil mono-utilisateur), deux backends derrière la même API async :
// - Redis (Upstash, API REST) quand ses variables sont là : requis sur Vercel ;
// - fichiers JSON dans data/ sinon (usage local).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./env.mjs";

function redisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function redis(...command) {
  const cfg = redisConfig();
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Stockage Redis indisponible (${data.error || `HTTP ${res.status}`})`);
  return data.result;
}

const K = {
  index: "plume:index",
  post: (id) => `plume:post:${id}`,
  settings: "plume:settings",
};

const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

const redisBackend = {
  async list() {
    const ids = (await redis("LRANGE", K.index, "0", "199")) || [];
    if (!ids.length) return [];
    const raw = (await redis("MGET", ...ids.map(K.post))) || [];
    return raw.map(parse).filter(Boolean);
  },
  async get(id) {
    return parse(await redis("GET", K.post(id)));
  },
  async insert(post) {
    await redis("SET", K.post(post.id), JSON.stringify(post));
    await redis("LPUSH", K.index, post.id);
  },
  async save(post) {
    await redis("SET", K.post(post.id), JSON.stringify(post));
  },
  async remove(id) {
    await redis("DEL", K.post(id));
    await redis("LREM", K.index, "0", id);
  },
  async readSettings() {
    return parse(await redis("GET", K.settings));
  },
  async writeSettings(value) {
    await redis("SET", K.settings, JSON.stringify(value));
  },
};

const POSTS_PATH = path.join(DATA_DIR, "posts.json");
const SETTINGS_PATH = path.join(DATA_DIR, "settings.json");

function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch {
    // Fichier illisible : on le met de côté pour qu'une écriture ne l'efface pas.
    const backup = `${file}.corrompu-${Date.now()}`;
    try {
      fs.copyFileSync(file, backup);
      console.error(`[stockage] ${path.basename(file)} illisible, sauvegarde : ${backup}`);
    } catch {
      /* on continue avec la valeur par défaut */
    }
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

const readPosts = () => {
  const p = readJson(POSTS_PATH, []);
  return Array.isArray(p) ? p : [];
};

const fileBackend = {
  async list() {
    return readPosts().slice(0, 200);
  },
  async get(id) {
    return readPosts().find((p) => p.id === id) || null;
  },
  async insert(post) {
    writeJson(POSTS_PATH, [post, ...readPosts()]);
  },
  async save(post) {
    writeJson(POSTS_PATH, readPosts().map((p) => (p.id === post.id ? post : p)));
  },
  async remove(id) {
    writeJson(POSTS_PATH, readPosts().filter((p) => p.id !== id));
  },
  async readSettings() {
    return readJson(SETTINGS_PATH, null);
  },
  async writeSettings(value) {
    writeJson(SETTINGS_PATH, value);
  },
};

const backend = () => (redisConfig() ? redisBackend : fileBackend);

export function storageKind() {
  if (redisConfig()) return "redis";
  return process.env.VERCEL ? "temporaire" : "fichiers";
}

export const newId = () => crypto.randomUUID();

export const listPosts = () => backend().list();
export const getPost = (id) => backend().get(id);
export const insertPost = (post) => backend().insert(post);
export const savePost = (post) => backend().save(post);
export const removePost = (id) => backend().remove(id);

const DEFAULT_SETTINGS = { voice: "", pairs: [] };

export async function readSettings() {
  const s = await backend().readSettings();
  return { ...DEFAULT_SETTINGS, ...(s || {}) };
}

export async function writeSettings(patch) {
  const next = { ...(await readSettings()), ...patch };
  await backend().writeSettings(next);
  return next;
}
