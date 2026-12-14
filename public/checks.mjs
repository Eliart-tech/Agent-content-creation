// Contrôles automatiques d'un post : partagés entre le serveur (correction auto)
// et le navigateur (contrôle en direct pendant que l'auteur retouche).
// Les règles reprennent les interdits du skill de voix ; la voix détaillée reste privée.

export const TYPES = {
  storytelling: "Storytelling",
  analyse: "Analyse",
  tips: "Tips",
  annonce: "Annonce",
};

// Tics d'IA et formules creuses. Comparés après normalisation (minuscules, apostrophe droite).
export const TICS = [
  "dans un monde où",
  "à l'ère de",
  "plonger",
  "plongeons",
  "révolutionn",
  "game changer",
  "game-changer",
  "il est crucial",
  "n'hésitez pas",
  "en somme",
  "force est de constater",
  "le constat est sans appel",
  "spoiler :",
  "voici pourquoi c'est important",
  "et si je vous disais",
  "devrait être illégal",
  "complètement dingue",
];

// Sigles courants : ne comptent pas comme des MAJUSCULES d'insistance.
const ACRONYMS = new Set(
  "IA AI ROI RAG KAG POC PME ETI DSI CEO CTO CDO API MCP LLM SaaS B2B B2C CRM ERP RGPD GDPR UX UI KPI USA PDF NDA SEO SEA AWS GPU CPU".split(" "),
);

const norm = (s) => s.toLowerCase().replace(/[’`]/g, "'");
// Les passages entre guillemets français sont des citations : ils échappent à la liste noire.
const withoutQuotes = (s) => s.replace(/«[^»]*»/g, " ");
const emojiCount = (s) => (s.match(/\p{Extended_Pictographic}/gu) || []).length;

export const splitTweets = (text) =>
  text
    .split(/\n\s*-{3,}\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean);

// Longueur au sens de X : un emoji compte double, un lien compte 23.
export function xLength(tweet) {
  const noLinks = tweet.replace(/https?:\/\/\S+/g, "x".repeat(23));
  return Array.from(noLinks).length + emojiCount(noLinks);
}

function common(text, issues) {
  const n = norm(withoutQuotes(text));
  if (/[—–]/.test(text)) issues.push({ level: "erreur", rule: "tirets", message: "Tiret cadratin ou demi-cadratin : remplace par « : », une parenthèse ou un retour à la ligne." });
  if (text.includes("§")) issues.push({ level: "erreur", rule: "paragraphe", message: "Signe « § » à retirer." });
  const tics = TICS.filter((t) => n.includes(t));
  if (tics.length) issues.push({ level: "erreur", rule: "tics", message: `Tic d'IA : ${tics.map((t) => `« ${t} »`).join(", ")}.` });
  if (/(commente[sz]?|écris)[^.\n]{0,40}(pour (le )?recevoir|en commentaire)|like si|accès gratuit/i.test(text)) {
    issues.push({ level: "erreur", rule: "appat", message: "Appât à engagement (« commente pour recevoir », « like si ») : à retirer." });
  }
  const figures = (n.match(/ce n'est pas|n'a jamais été|la question n'est plus/g) || []).length;
  if (figures > 1) issues.push({ level: "alerte", rule: "figure", message: `${figures} figures « Ce n'est pas X, c'est Y » ou équivalentes : une seule par post.` });
  const placeholders = text.match(/\[(ANECDOTE À CONFIRMER|À COMPLÉTER|À TAGUER)[^\]]*\]/gi) || [];
  if (placeholders.length) issues.push({ level: "info", rule: "a-completer", message: `${placeholders.length} passage(s) à compléter par toi : ${placeholders.slice(0, 3).join(" ")}` });
}

function caps(text, type, issues) {
  // Un mot déjà en hashtag (#MARQUE) est un nom propre : il ne compte pas.
  const own = new Set((text.match(/#[\p{L}\d_]+/gu) || []).map((t) => t.slice(1).toUpperCase()));
  const words = (text.match(/(?<![#\p{L}\d])[A-ZÀÂÉÈÊÎÔÛÇ]{4,}(?![\p{L}\d])/gu) || []).filter((w) => !ACRONYMS.has(w) && !own.has(w));
  const max = type === "storytelling" ? 3 : 0;
  if (words.length > max) {
    issues.push({
      level: "alerte",
      rule: "majuscules",
      message: type === "storytelling"
        ? `${words.length} mots en MAJUSCULES : 3 au maximum.`
        : `MAJUSCULES d'insistance (${words.slice(0, 3).join(", ")}) : réservées au storytelling.`,
    });
  }
}

export function checkLinkedIn(text, type = "") {
  const issues = [];
  const body = text.trim();
  const len = body.length;
  const min = type === "annonce" ? 300 : 1200;
  if (len > 2000) issues.push({ level: "erreur", rule: "longueur", message: `${len} caractères : 2 000 au maximum.` });
  else if (len < min) issues.push({ level: "alerte", rule: "longueur", message: `${len} caractères : vise au moins ${min}.` });
  common(body, issues);
  // Lien dans le corps : la source va en note *, le lien en premier commentaire.
  const lines = body.split("\n").filter((l) => !/^\*\s*:/.test(l.trim()));
  if (lines.some((l) => /https?:\/\/|www\./i.test(l))) {
    issues.push({ level: "erreur", rule: "lien", message: "Lien dans le corps du post : mets-le en premier commentaire." });
  }
  const hook = body.split(/\n\s*\n/)[0] || "";
  if (hook.length > 220) issues.push({ level: "alerte", rule: "hook", message: `Hook de ${hook.length} caractères : il risque d'être coupé avant « voir plus » (vise 200).` });
  const tags = body.match(/(^|\s)#[\p{L}\d_]+/gu) || [];
  if (tags.length !== 3) issues.push({ level: "alerte", rule: "hashtags", message: `${tags.length} hashtag(s) : vise 3.` });
  const emojis = emojiCount(body);
  if (emojis > 5) issues.push({ level: "alerte", rule: "emojis", message: `${emojis} emojis : reste rare et utile (5 au maximum).` });
  caps(body, type, issues);
  return { length: len, issues };
}

export function checkX(text, type = "") {
  const issues = [];
  const tweets = splitTweets(text);
  tweets.forEach((t, i) => {
    const l = xLength(t);
    if (l > 280) issues.push({ level: "erreur", rule: "longueur", message: `Tweet ${i + 1} : ${l} caractères sur 280.` });
  });
  if (tweets.length > 1 && (tweets.length < 4 || tweets.length > 8)) {
    issues.push({ level: "alerte", rule: "thread", message: `Thread de ${tweets.length} tweets : vise 4 à 8.` });
  }
  if (tweets[0] && /https?:\/\//.test(tweets[0])) {
    issues.push({ level: "alerte", rule: "lien", message: "Lien dans le premier tweet : X le pénalise, mets-le en réponse." });
  }
  const tags = text.match(/(^|\s)#[\p{L}\d_]+/gu) || [];
  if (tags.length > 2) issues.push({ level: "alerte", rule: "hashtags", message: `${tags.length} hashtags : 2 au maximum sur X.` });
  common(text, issues);
  caps(text, type, issues);
  return { length: tweets.reduce((s, t) => s + xLength(t), 0), tweets: tweets.map(xLength), issues };
}

export function checkPost(platform, text, type) {
  return platform === "x" ? checkX(text, type) : checkLinkedIn(text, type);
}
