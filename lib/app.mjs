// Routes de l'API, communes au serveur local (server.mjs) et à la fonction Vercel (api/index.js).
import crypto from "node:crypto";
import { config } from "./env.mjs";
import { hasApiKey } from "./claude.mjs";
import { inspire, versions, write, revise, adaptToX } from "./agent.mjs";
import { loadVoice, DEFAULT_VEILLE } from "./voice.mjs";
import { listPosts, getPost, insertPost, savePost, removePost, newId, readSettings, writeSettings, storageKind } from "./store.mjs";
import { checkPost } from "../public/checks.mjs";
import { mediaOf, mediaSummary } from "./media.mjs";

// Budget d'une requête : sous les 300 s de Vercel, large en local.
const budget = () => Date.now() + (process.env.VERCEL ? 285000 : 9 * 60000);

const PLATFORMS = ["linkedin", "x"];
const TYPES = ["storytelling", "analyse", "tips", "annonce"];

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function platformOf(v) {
  if (!PLATFORMS.includes(v)) throw fail("Plateforme inconnue (linkedin ou x).");
  return v;
}

const NO_SUBJECT = "Donne un sujet : une idée, un lien, une note, ou joins une image ou une vidéo.";

const typeOf = (v) => (TYPES.includes(v) ? v : null);
const text = (v, max = 20000) => String(v ?? "").slice(0, max);

async function recentPosts() {
  const all = await listPosts();
  return all.slice(0, 12).map((p) => ({ createdAt: p.createdAt, platform: p.platform, type: p.type, niveau: p.niveau, hook: p.hooks?.[0] || "" }));
}

function summary(p) {
  return {
    id: p.id,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    platform: p.platform,
    type: p.type,
    niveau: p.niveau,
    hook: (p.texte || "").split("\n").find((l) => l.trim()) || "",
    status: p.status,
    parentId: p.parentId || null,
  };
}

function newPost({ platform, subject, version, answers, media = [], result, parentId = null }) {
  const now = new Date().toISOString();
  return {
    id: newId(),
    createdAt: now,
    updatedAt: now,
    platform,
    status: "brouillon",
    subject,
    version: version || null,
    answers: answers || "",
    media,
    parentId,
    researchNotes: result.research?.notes || "",
    costUsd: result.costUsd,
    autoFixed: Boolean(result.autoFixed),
    revisions: [],
    ...result.post,
  };
}

function withRevision(post, note) {
  return [{ at: new Date().toISOString(), note, texte: post.texte }, ...(post.revisions || [])].slice(0, 10);
}

async function mustGet(id) {
  const post = await getPost(text(id, 100));
  if (!post) throw fail("Post introuvable.", 404);
  return post;
}

const routes = {
  "GET status": async () => {
    const voice = await loadVoice();
    return {
      hasKey: hasApiKey(),
      model: config.model,
      effort: config.effort,
      storage: storageKind(),
      voiceSource: voice.source,
      pairs: voice.pairs.length,
    };
  },

  "GET settings": async () => {
    const s = await readSettings();
    const voice = await loadVoice();
    return { voice: s.voice || "", voiceSource: voice.source, pairs: voice.pairs, veille: s.veille || DEFAULT_VEILLE };
  },

  "POST settings": async (_req, body) => {
    const patch = {};
    if (typeof body.voice === "string") patch.voice = text(body.voice, 200000);
    if (typeof body.veille === "string") patch.veille = text(body.veille, 1000).trim();
    await writeSettings(patch);
    return routes["GET settings"]();
  },

  "POST pairs": async (_req, body) => {
    const ecrit = text(body.ecrit, 200).trim();
    const parle = text(body.parle, 200).trim();
    if (!ecrit || !parle) throw fail("Il faut les deux : le mot écrit et sa version parlée.");
    const s = await readSettings();
    const pairs = [...(s.pairs || []).filter((p) => p.ecrit.toLowerCase() !== ecrit.toLowerCase()), { ecrit, parle }];
    await writeSettings({ pairs });
    return { pairs };
  },

  "POST pairs/delete": async (_req, body) => {
    const s = await readSettings();
    const pairs = (s.pairs || []).filter((p) => p.ecrit !== body.ecrit);
    await writeSettings({ pairs });
    return { pairs };
  },

  "POST inspire": async (_req, body) =>
    inspire({ platform: platformOf(body.platform), envie: text(body.envie, 2000).trim(), recent: await recentPosts(), deadline: budget() }),

  "POST versions": async (_req, body) => {
    const subject = text(body.subject).trim();
    const media = mediaOf(body.media);
    if (!subject && !media.length) throw fail(NO_SUBJECT);
    return versions({ platform: platformOf(body.platform), subject, type: typeOf(body.type), niv: text(body.niveau, 10) || null, media, deadline: budget() });
  },

  "POST write": async (_req, body) => {
    const platform = platformOf(body.platform);
    const subject = text(body.subject).trim();
    const media = mediaOf(body.media);
    if (!subject && !media.length) throw fail(NO_SUBJECT);
    const version = body.version && typeof body.version === "object" ? body.version : null;
    const answers = text(body.answers, 8000);
    const research = body.research?.notes ? { notes: text(body.research.notes, 20000), sources: Array.isArray(body.research.sources) ? body.research.sources.slice(0, 12) : [] } : null;
    const result = await write({ platform, subject, type: typeOf(body.type), niv: text(body.niveau, 10) || null, version, answers, media, research, deadline: budget() });
    const post = newPost({ platform, subject, version, answers, media: mediaSummary(media), result });
    await insertPost(post);
    return post;
  },

  "POST revise": async (_req, body) => {
    const post = await mustGet(body.id);
    const instruction = text(body.instruction, 4000).trim();
    if (!instruction) throw fail("Dis ce qu'il faut changer.");
    const { post: next, costUsd } = await revise({ platform: post.platform, post, instruction, notes: post.researchNotes, deadline: budget() });
    const updated = {
      ...post,
      ...next,
      sources: next.sources.length ? next.sources : post.sources,
      revisions: withRevision(post, instruction),
      costUsd: (post.costUsd || 0) + costUsd,
      updatedAt: new Date().toISOString(),
    };
    await savePost(updated);
    return updated;
  },

  "POST adapt-x": async (_req, body) => {
    const source = await mustGet(body.id);
    if (source.platform !== "linkedin") throw fail("Seul un post LinkedIn se décline pour X.");
    const result = await adaptToX({ post: source, notes: source.researchNotes, deadline: budget() });
    const post = newPost({ platform: "x", subject: source.subject, version: source.version, answers: source.answers, media: source.media || [], result: { ...result, research: { notes: source.researchNotes } }, parentId: source.id });
    if (!post.sources.length) post.sources = source.sources;
    await insertPost(post);
    return post;
  },

  // Retouche manuelle de l'auteur : on recalcule les contrôles, sans appel à Claude.
  "POST save": async (_req, body) => {
    const post = await mustGet(body.id);
    const next = { ...post };
    if (typeof body.texte === "string" && body.texte !== post.texte) {
      next.revisions = withRevision(post, "retouche manuelle");
      next.texte = text(body.texte, 30000);
      next.checks = checkPost(post.platform, next.texte, post.type);
    }
    if (["brouillon", "valide", "publie"].includes(body.status)) next.status = body.status;
    next.updatedAt = new Date().toISOString();
    await savePost(next);
    return next;
  },

  "GET posts": async () => (await listPosts()).map(summary),

  "GET post": async (req) => mustGet(new URL(req.url, "http://localhost").searchParams.get("id")),

  "POST delete": async (_req, body) => {
    await removePost(text(body.id, 100));
    return { ok: true };
  },
};

function routePath(req) {
  const url = new URL(req.url, "http://localhost");
  // Sur Vercel, la réécriture passe la route dans __route.
  const r = url.searchParams.get("__route") ?? url.pathname.replace(/^\/api\/?/, "");
  return r.replace(/\/$/, "");
}

function readBody(req) {
  // Sur Vercel, le corps JSON est déjà lu et exposé par req.body.
  if ("body" in req) {
    let b;
    try {
      b = req.body;
    } catch {
      return Promise.reject(fail("JSON invalide"));
    }
    if (b && typeof b === "object" && !Buffer.isBuffer(b)) return Promise.resolve(b);
    if (typeof b === "string" || Buffer.isBuffer(b)) {
      try {
        return Promise.resolve(b.length ? JSON.parse(b.toString()) : {});
      } catch {
        return Promise.reject(fail("JSON invalide"));
      }
    }
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 5e6) reject(fail("Requête trop lourde"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(fail("JSON invalide"));
      }
    });
    req.on("error", reject);
  });
}

function json(res, status, value) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

function authorized(req) {
  const expected = config.appPassword;
  if (!expected) return true;
  const given = String(req.headers?.["x-app-password"] || "");
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function handleApi(req, res) {
  try {
    const route = routePath(req);
    const handler = routes[`${req.method} ${route}`];
    if (!handler) return json(res, 404, { error: "Route inconnue" });
    if (!authorized(req)) return json(res, 401, { error: "Mot de passe requis.", locked: true });
    // JSON exigé : un formulaire d'un autre site ne peut pas déclencher de génération payante.
    if (req.method === "POST" && !/^application\/json\b/i.test(String(req.headers?.["content-type"] || ""))) {
      return json(res, 415, { error: "JSON attendu." });
    }
    const body = req.method === "POST" ? await readBody(req) : null;
    return json(res, 200, await handler(req, body || {}));
  } catch (error) {
    const message = String(error?.message || error);
    console.error(`[erreur] ${req.method} ${req.url} : ${message}`);
    return json(res, error?.status || 400, { error: message });
  }
}
