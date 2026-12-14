// Appels à l'API Claude : sorties structurées validées par zod, recherche web côté serveur,
// fallback serveur en cas de refus (beta server-side-fallback).
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { config } from "./env.mjs";

// Construit paresseusement : le .env est chargé par server.mjs après les imports.
let clientInstance = null;
function client() {
  if (!clientInstance) {
    // Sur Vercel la fonction est tuée à 300 s : chaque appel reçoit son propre budget, sans relance.
    clientInstance = process.env.VERCEL
      ? new Anthropic({ timeout: 280 * 1000, maxRetries: 0 })
      : new Anthropic({ timeout: 10 * 60 * 1000 });
  }
  return clientInstance;
}

export const hasApiKey = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

function requireKey() {
  if (!hasApiKey()) {
    throw new Error(
      process.env.VERCEL
        ? "Clé API absente : ajoute ANTHROPIC_API_KEY dans Vercel (Settings, Environment Variables), puis redéploie."
        : "Clé API absente : copie .env.example vers .env, renseigne ANTHROPIC_API_KEY, puis relance.",
    );
  }
}

function friendlyError(error) {
  if (error instanceof Anthropic.AuthenticationError) return "Clé API invalide. Vérifie ANTHROPIC_API_KEY.";
  if (error instanceof Anthropic.RateLimitError) return "Limite de débit atteinte côté API. Réessaie dans une minute.";
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return process.env.VERCEL
      ? "Génération trop longue pour la limite Vercel (5 min). Réessaie, ou mets CLAUDE_EFFORT à « low »."
      : "Délai dépassé côté API Claude. Réessaie.";
  }
  if (error instanceof Anthropic.APIConnectionError) return "Impossible de joindre l'API Claude (réseau).";
  if (error instanceof Anthropic.APIError && (error.status === 529 || error.status >= 500)) {
    return `Claude est momentanément indisponible (erreur ${error.status}). Réessaie dans une minute.`;
  }
  if (error instanceof Anthropic.APIError) return `Erreur API Claude (${error.status}) : ${error.message}`;
  return String(error?.message || error);
}

// Tarifs publics ($ par million de jetons, entrée / sortie), pour afficher le coût d'un post.
const PRICES = {
  "claude-fable-5-2": [8, 40],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const WEB_SEARCH_USD = 0.01;

function usageCost(model, usage) {
  const p = PRICES[model];
  if (!p || !usage) return 0;
  const input =
    (usage.input_tokens || 0) + 1.25 * (usage.cache_creation_input_tokens || 0) + 0.1 * (usage.cache_read_input_tokens || 0);
  const searches = usage.server_tool_use?.web_search_requests || 0;
  return (input * p[0] + (usage.output_tokens || 0) * p[1]) / 1e6 + searches * WEB_SEARCH_USD;
}

// Le SDK déplace les `enum` dans la description du schéma envoyé : on les remet,
// pour que Claude ne puisse répondre qu'avec une valeur prévue.
function outputFormat(schema) {
  const fmt = zodOutputFormat(schema);
  const restore = (raw, sent) => {
    if (!raw || !sent || typeof raw !== "object" || typeof sent !== "object") return;
    if (Array.isArray(raw.enum) && sent.type === "string") {
      sent.enum = raw.enum;
      if (typeof sent.description === "string") {
        const d = sent.description.replace(/\s*\{[^{}]*enum: \[.*\]\}$/s, "").trim();
        if (d) sent.description = d;
        else delete sent.description;
      }
    }
    for (const k of ["properties", "$defs"]) {
      if (raw[k]) for (const name of Object.keys(raw[k])) restore(raw[k][name], sent[k]?.[name]);
    }
    if (raw.items) restore(raw.items, sent.items);
    for (const k of ["anyOf", "oneOf", "allOf"]) {
      if (Array.isArray(raw[k])) raw[k].forEach((v, i) => restore(v, (sent[k] || sent.anyOf)?.[i]));
    }
  };
  restore(z.toJSONSchema(schema, { reused: "ref" }), fmt.schema);
  return { type: "json_schema", schema: fmt.schema };
}

// `system` : blocs de texte stables (la voix), mis en cache ; `user` : la demande du moment ;
// `blocks` : contenus placés avant la demande (images jointes au sujet).
export async function structuredCall({ system, user, blocks = [], schema, maxTokens = 16000, effort, timeoutMs }) {
  requireKey();
  const model = config.model;
  const systemBlocks = system.map((text, i) =>
    i === system.length - 1 ? { type: "text", text, cache_control: { type: "ephemeral" } } : { type: "text", text },
  );
  let response;
  try {
    response = await client().beta.messages.create(
      {
        model,
        max_tokens: maxTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: systemBlocks,
        output_config: { effort: effort || config.effort, format: outputFormat(schema) },
        messages: [{ role: "user", content: blocks.length ? [...blocks, { type: "text", text: user }] : user }],
      },
      timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : undefined,
    );
  } catch (error) {
    throw new Error(friendlyError(error));
  }
  const costUsd = usageCost(response.model || model, response.usage);
  if (response.stop_reason === "refusal") {
    throw new Error(`Demande refusée par les garde-fous (${response.stop_details?.explanation || "sans détail"}). Reformule le sujet.`);
  }
  if (response.stop_reason === "max_tokens") throw new Error("Réponse tronquée. Réessaie.");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Réponse illisible du modèle. Réessaie.");
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) throw new Error(`Réponse hors format : ${checked.error.issues[0]?.message || "inattendue"}`);
  return { data: checked.data, costUsd };
}

const RESEARCH_SYSTEM =
  "Tu fais une recherche factuelle rapide pour préparer un post LinkedIn ou X. " +
  "Tu ne gardes que des faits vérifiés dans les pages trouvées : qui, quoi, quand (date précise), combien, avec la source. " +
  "Tu signales clairement ce qui ne se vérifie pas. Pas d'avis, pas de rédaction du post. Réponds en français.";

// Recherche web côté Anthropic. Rend une note de faits datés et la liste des pages citées.
export async function research({ prompt, maxUses = 5, fetch = false, timeoutMs = 120000 }) {
  requireKey();
  const model = config.model;
  const deadline = Date.now() + timeoutMs;
  const messages = [{ role: "user", content: prompt }];
  const found = new Map();
  const cited = new Map();
  let costUsd = 0;
  let notes = "";
  // La recherche peut rendre la main en cours de route (pause_turn) : on relance au plus 3 fois.
  for (let turn = 0; turn < 3; turn++) {
    const left = deadline - Date.now();
    if (left < 5000) break;
    let response;
    try {
      response = await client().beta.messages.create(
        {
          model,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: RESEARCH_SYSTEM,
          output_config: { effort: "low" },
          tools: [
            {
              type: "web_search_20260318",
              name: "web_search",
              max_uses: maxUses,
              user_location: { type: "approximate", country: "FR", timezone: "Europe/Paris" },
            },
            // Lecture d'une page dont l'auteur a donné le lien (web fetch ne lit que les liens présents dans la demande).
            ...(fetch ? [{ type: "web_fetch_20260318", name: "web_fetch", max_uses: 3 }] : []),
          ],
          messages,
        },
        { timeout: left, maxRetries: 0 },
      );
    } catch (error) {
      throw new Error(`Recherche web : ${friendlyError(error)}`);
    }
    costUsd += usageCost(response.model || model, response.usage);
    if (response.stop_reason === "refusal") throw new Error("La recherche web a été refusée par les garde-fous.");
    for (const block of response.content) {
      // Une recherche en échec renvoie un objet d'erreur, pas une liste de résultats.
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const r of block.content) if (r?.url && !found.has(r.url)) found.set(r.url, { titre: r.title || r.url, url: r.url });
      }
      if (block.type === "web_fetch_tool_result" && block.content?.url && !found.has(block.content.url)) {
        found.set(block.content.url, { titre: block.content.content?.title || block.content.url, url: block.content.url });
      }
      if (block.type === "text") {
        notes += block.text;
        for (const c of block.citations || []) {
          if (c.url && !cited.has(c.url)) cited.set(c.url, { titre: c.title || c.url, url: c.url });
        }
      }
    }
    if (response.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: response.content });
  }
  const sources = [...(cited.size ? cited : found).values()].slice(0, 12);
  return { notes: notes.trim(), sources, costUsd };
}
