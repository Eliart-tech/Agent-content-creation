// L'agent de rédaction : pistes (« Inspire-moi »), 3 versions (« J'ai un sujet »),
// post complet, retouche et déclinaison X. La voix vient du skill privé de l'auteur.
import { z } from "zod";
import { structuredCall, research } from "./claude.mjs";
import { loadVoice } from "./voice.mjs";
import { mediaBlocks, mediaText } from "./media.mjs";
import { checkPost, TYPES } from "../public/checks.mjs";

const OPERATING = `Tu es l'agent de rédaction des posts LinkedIn et X de l'auteur décrit dans le skill de voix ci-dessus. Ce skill est ta référence : voix, types de posts, interdits, visuel, format de livraison.

Règles de cet outil (elles priment sur le skill quand ils diffèrent) :
- Tu ne publies rien : l'auteur copie le texte et publie lui-même.
- Tu ne poses pas de question en cours de rédaction. Ce qui manque va dans les champs prévus (manque, questions, a_trancher), ou dans le texte entre crochets : [ANECDOTE À CONFIRMER : ce qu'il faudrait], [À COMPLÉTER : ce qu'il faut], [À TAGUER : qui].
- Tu n'inventes aucun fait, chiffre, date, nom, citation ni anecdote. Faits utilisables : le sujet, ce qu'on voit clairement dans les médias joints, les réponses de l'auteur et les notes de recherche fournies. Ce qui ne s'y trouve pas sort du post.
- Langue parlée : chaque phrase doit sonner comme l'auteur qui parle à un client autour d'un café, pas comme un livre blanc. Applique le vocabulaire parlé du skill et les paires ajoutées par l'auteur.
- Aucun tiret cadratin ni demi-cadratin dans ce que tu rends.

Codes des types : storytelling (type 1), analyse (type 2, marché ou actualité), tips (type 3, avec un niveau de 0,5 à 3), annonce (type 4).

Format X (règles par défaut tant que le skill n'en donne pas) : même voix, en plus court et plus direct. Soit un tweet seul de 280 caractères au maximum, soit un thread de 4 à 8 tweets de 280 caractères au maximum chacun (un emoji compte double). Le tweet 1 tient seul et donne envie de lire la suite, sans lien. Un seul point par tweet. Pas de note de source avec astérisque : la source va dans le dernier tweet ou en premier commentaire. 0 à 2 hashtags. Dans le texte rendu, sépare les tweets par une ligne qui contient seulement ---.`;

const TypeEnum = z.enum(["storytelling", "analyse", "tips", "annonce"]);
const niveau = z.string().nullable().describe("Pour un tips : 0,5, 1, 2 ou 3. Sinon null.");

const PistesSchema = z.object({
  pistes: z
    .array(
      z.object({
        type: TypeEnum,
        niveau,
        angle: z.string().describe("L'angle en une phrase"),
        hook: z.string().describe("La première ligne du post, dans la voix de l'auteur"),
        matiere: z.string().describe("Sur quoi le post s'appuie : le fait daté et sa source pour une actu, la méthode pour un tips, le souvenir à raconter pour un storytelling"),
        question: z.string().nullable().describe("Storytelling seulement : la question qui réveille un souvenir de l'auteur. Sinon null."),
      }),
    )
    .describe("Exactement 5 pistes"),
  reco: z.object({ numero: z.number().int().describe("Numéro de la piste recommandée, de 1 à 5"), pourquoi: z.string() }),
});

const Lettre = z.enum(["A", "B", "C"]);
const VersionsSchema = z.object({
  versions: z
    .array(
      z.object({
        lettre: Lettre,
        type: TypeEnum,
        niveau,
        angle: z.string().describe("L'angle en une phrase"),
        hook: z.string().describe("La première ligne du post"),
        plan: z.array(z.string()).describe("Le déroulé du post en 3 lignes"),
        manque: z.array(z.string()).describe("Ce qu'il manque pour l'écrire sans rien inventer (anecdote, source, chiffre). Vide si rien ne manque."),
        questions: z.array(z.string()).describe("0 à 3 questions courtes à poser à l'auteur pour obtenir la matière manquante"),
      }),
    )
    .describe("Exactement 3 versions : A, B et C"),
  reco: z.object({ lettre: Lettre, pourquoi: z.string().describe("Pourquoi cette version, en une phrase") }),
});

const PostSchema = z.object({
  type: TypeEnum,
  niveau,
  hooks: z.array(z.string()).describe("3 hooks au choix (une scène, une question choc, un constat terrain). Le premier est celui qui ouvre le texte."),
  texte: z.string().describe("Le post complet prêt à publier. LinkedIn : hashtags compris en fin de post. X : tweets séparés par une ligne ---."),
  visuel: z.object({
    type: z.string(),
    ce_qu_on_voit: z.string(),
    cadrage: z.string(),
    texte_incruste: z.string(),
    plan_b: z.string(),
    texte_alternatif: z.string(),
  }),
  a_taguer: z.array(z.string()).describe("Personnes réellement liées au post, ou [À TAGUER : qui]. Vide si personne."),
  premier_commentaire: z.string().nullable().describe("Le lien source ou un complément, à poster en premier commentaire. null si rien."),
  a_trancher: z.array(z.string()).describe("Les 10 % laissés à l'auteur : choix, vérifications, passages à compléter"),
  sources: z.array(z.object({ titre: z.string(), url: z.string() })).describe("Uniquement des pages présentes dans les notes de recherche. Vide sans recherche."),
  autres_versions: z.array(z.string()).describe("Mode « écris direct » seulement : les 2 autres versions possibles, une ligne chacune. Sinon vide."),
});

const PLATFORM = { linkedin: "LinkedIn", x: "X" };
const hasUrl = (s) => /https?:\/\/\S+/i.test(s || "");
const today = () => new Date().toISOString().slice(0, 10);
const subjectText = (subject) => subject || "(Pas de texte : le sujet est dans les médias joints.)";

function systemBlocks(voice) {
  return [`=== SKILL DE VOIX DE L'AUTEUR ===\n\n${voice.text}`, OPERATING];
}

function pairsText(voice) {
  if (!voice.pairs.length) return null;
  return [
    "=== VOCABULAIRE AJOUTÉ PAR L'AUTEUR (écrit à éviter → parlé à préférer) ===",
    ...voice.pairs.map((p) => `- « ${p.ecrit} » → « ${p.parle} »`),
  ].join("\n");
}

const join = (lines) => lines.filter((l) => l !== null && l !== undefined && l !== "").join("\n");

function typeLabel(type, niv) {
  if (!type) return "au choix";
  return `${TYPES[type] || type}${type === "tips" && niv ? ` niveau ${niv}` : ""}`;
}

function recentText(recent) {
  if (!recent?.length) return "Aucun post récent enregistré.";
  return recent.map((p) => `- ${p.createdAt.slice(0, 10)} · ${PLATFORM[p.platform]} · ${typeLabel(p.type, p.niveau)} · « ${p.hook} »`).join("\n");
}

// ---------- Mode A : « Inspire-moi » ----------

export async function inspire({ platform, envie, recent, deadline }) {
  const voice = await loadVoice();
  const r = await research({
    prompt: join([
      `Nous sommes le ${today()}. Trouve 4 ou 5 actualités des 7 derniers jours sur ce thème : ${voice.veille}`,
      envie ? `L'auteur a envie de parler de : ${envie}` : null,
      "Pour chacune : ce qui s'est passé, la date précise, les chiffres clés, les entreprises nommées, et la source.",
      "Fais au plus 5 recherches. Note de 300 mots maximum.",
    ]),
    timeoutMs: Math.min(100000, deadline - Date.now() - 60000),
  });
  const { data, costUsd } = await structuredCall({
    system: systemBlocks(voice),
    user: join([
      `Mode « Inspire-moi » pour un post ${PLATFORM[platform]}. L'auteur n'a pas de sujet.`,
      "Propose exactement 5 pistes, une ligne chacune : 2 actualités tirées des notes de recherche (type analyse, avec le fait daté et la source dans matiere), 2 tips (un niveau 0,5 à 1, un niveau 2 à 3, sur des sujets absents des posts récents), 1 storytelling.",
      "Pour le storytelling, n'invente aucun souvenir : propose une question qui réveille un vrai souvenir de l'auteur, et un hook qui marchera une fois la réponse donnée.",
      "Tiens compte de la rotation du skill : le type qui manque dans la semaine passe en premier. Recommande une piste.",
      envie ? `Envie de l'auteur : ${envie}` : null,
      pairsText(voice),
      "",
      "=== POSTS RÉCENTS DE L'AUTEUR ===",
      recentText(recent),
      "",
      `=== NOTES DE RECHERCHE (${today()}) ===`,
      r.notes || "Recherche vide : propose les actus en signalant qu'il faut les vérifier.",
    ]),
    schema: PistesSchema,
    maxTokens: 12000,
    timeoutMs: Math.max(30000, deadline - Date.now() - 5000),
  });
  return { ...data, sources: r.sources, costUsd: costUsd + r.costUsd, voiceSource: voice.source };
}

// ---------- Mode B : « J'ai un sujet » ----------

export async function versions({ platform, subject, type, niv, media = [], deadline }) {
  const voice = await loadVoice();
  let r = { notes: "", sources: [], costUsd: 0 };
  // Un lien donné en sujet : on le lit avant de proposer des angles.
  if (hasUrl(subject)) {
    r = await research({
      prompt: `Lis la ou les pages de ce sujet et résume les faits utiles pour un post (qui, quoi, quand, combien), en 250 mots maximum :\n\n${subject}`,
      fetch: true,
      maxUses: 2,
      timeoutMs: Math.min(90000, deadline - Date.now() - 60000),
    });
  }
  const { data, costUsd } = await structuredCall({
    system: systemBlocks(voice),
    user: join([
      `Mode « J'ai un sujet » pour un post ${PLATFORM[platform]}.`,
      type
        ? `L'auteur a fixé le type : ${typeLabel(type, niv)}. Propose 3 angles différents de ce type.`
        : "Propose 3 versions du sujet de 3 types différents (le même sujet raconté en storytelling, en analyse et en tips), sauf si un type ne tient pas du tout : alors 2 angles du meilleur type.",
      "Pour chaque version : type, angle, hook dans la voix de l'auteur, plan en 3 lignes, ce qu'il manque, et les questions à poser pour l'obtenir. Recommande une version.",
      "Un storytelling sans vécu fourni par l'auteur doit lister ce qui manque et poser les 3 questions du skill (où et quand, ce qui s'est passé, ce qu'il en a retenu).",
      pairsText(voice),
      "",
      "=== SUJET DE L'AUTEUR ===",
      subjectText(subject),
      mediaText(media),
      r.notes ? `\n=== CONTENU DU LIEN (${today()}) ===\n${r.notes}` : null,
    ]),
    blocks: mediaBlocks(media),
    schema: VersionsSchema,
    maxTokens: 12000,
    timeoutMs: Math.max(30000, deadline - Date.now() - 5000),
  });
  return { ...data, research: r, costUsd: costUsd + r.costUsd, voiceSource: voice.source };
}

// ---------- Post complet ----------

function needsResearch({ subject, version, type }) {
  const t = version?.type || type;
  if (hasUrl(subject)) return true;
  // Sujet uniquement en images : rien à chercher sur le web.
  if (!subject.trim()) return false;
  return !(t === "storytelling" || t === "annonce");
}

function versionText(v) {
  if (!v) return null;
  return join([
    "=== VERSION CHOISIE PAR L'AUTEUR ===",
    `Type : ${typeLabel(v.type, v.niveau)}`,
    `Angle : ${v.angle}`,
    `Hook envisagé : ${v.hook}`,
    v.plan?.length ? `Plan :\n${v.plan.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : null,
    v.manque?.length ? `Il manquait : ${v.manque.join(" ; ")}` : null,
  ]);
}

function finish(platform, data) {
  const checks = checkPost(platform, data.texte, data.type);
  return { ...data, checks };
}

const blocking = (checks) => checks.issues.filter((i) => i.level === "erreur");

export async function write({ platform, subject, type, niv, version, answers, media = [], research: given, deadline }) {
  const voice = await loadVoice();
  let r = given?.notes ? { ...given, costUsd: 0 } : { notes: "", sources: [], costUsd: 0 };
  if (!r.notes && needsResearch({ subject, version, type })) {
    r = await research({
      prompt: join([
        `Nous sommes le ${today()}. Vérifie les faits utiles à un post sur ce sujet : chiffres, dates, noms, annonces officielles, études.`,
        version ? `Angle retenu : ${version.angle}` : null,
        hasUrl(subject) ? "Lis d'abord le ou les liens du sujet." : null,
        "Fais au plus 4 recherches. Note de 300 mots maximum, avec la source de chaque fait.",
        "",
        subject,
      ]),
      fetch: hasUrl(subject),
      maxUses: 4,
      timeoutMs: Math.min(100000, deadline - Date.now() - 120000),
    });
  }
  const { data, costUsd } = await structuredCall({
    system: systemBlocks(voice),
    user: join([
      `Écris le post ${PLATFORM[platform]} complet, prêt à 90 %, selon le skill : 3 hooks au choix, le post avec le premier hook, le brief visuel, les tags, les hashtags, le premier commentaire, tes 10 % à trancher et les sources vérifiées.`,
      platform === "linkedin"
        ? "Longueur : 1 200 à 2 000 caractères, hashtags compris (annonce : court). Les sources vont en note * en bas du post, jamais en lien dans le corps."
        : "Respecte le format X des règles de l'outil.",
      version
        ? "Suis la version choisie."
        : `L'auteur dit « écris direct » : choisis la meilleure version${type ? ` (type imposé : ${typeLabel(type, niv)})` : ""}, écris-la, et donne les 2 autres en une ligne chacune dans autres_versions.`,
      "Relis avant de rendre : interdits du skill, vocabulaire parlé, faits tous présents dans les notes ou les réponses de l'auteur.",
      pairsText(voice),
      "",
      "=== SUJET DE L'AUTEUR ===",
      subjectText(subject),
      mediaText(media),
      versionText(version),
      answers?.trim() ? `\n=== RÉPONSES DE L'AUTEUR (matière réelle, en vrac) ===\n${answers}` : null,
      r.notes ? `\n=== NOTES DE RECHERCHE (${today()}) ===\n${r.notes}\n\nPages : ${r.sources.map((s) => `${s.titre} (${s.url})`).join(" ; ")}` : "\nPas de recherche web pour ce post : aucun fait extérieur.",
    ]),
    blocks: mediaBlocks(media),
    schema: PostSchema,
    maxTokens: 16000,
    timeoutMs: Math.max(40000, deadline - Date.now() - 70000),
  });
  let post = finish(platform, data);
  let cost = costUsd + r.costUsd;
  let autoFixed = false;
  // Une seule correction automatique, et seulement s'il reste le temps.
  if (blocking(post.checks).length && deadline - Date.now() > 70000) {
    const fixed = await fix({ platform, post, voice, deadline });
    post = fixed.post;
    cost += fixed.costUsd;
    autoFixed = true;
  }
  return { post, research: r, costUsd: cost, autoFixed, voiceSource: voice.source };
}

function postText(post) {
  return join([
    `Type : ${typeLabel(post.type, post.niveau)}`,
    `Hooks : ${post.hooks.map((h) => `« ${h} »`).join(" / ")}`,
    "Texte :",
    post.texte,
    `Visuel : ${JSON.stringify(post.visuel)}`,
    `À taguer : ${post.a_taguer.join(", ") || "personne"}`,
    `Premier commentaire : ${post.premier_commentaire || "aucun"}`,
    `À trancher : ${post.a_trancher.join(" ; ")}`,
    `Sources : ${post.sources.map((s) => `${s.titre} (${s.url})`).join(" ; ") || "aucune"}`,
  ]);
}

async function fix({ platform, post, voice, deadline }) {
  const problems = blocking(post.checks).map((i) => `- ${i.message}`).join("\n");
  return revise({
    platform,
    post,
    instruction: `Corrige uniquement ces points, sans rien changer d'autre :\n${problems}`,
    voice,
    deadline,
  });
}

// ---------- Retouche (consigne de l'auteur) ----------

export async function revise({ platform, post, instruction, notes, voice, deadline }) {
  const v = voice || (await loadVoice());
  const { data, costUsd } = await structuredCall({
    system: systemBlocks(v),
    user: join([
      `Retouche ce post ${PLATFORM[platform]}. Applique la consigne de l'auteur et seulement elle : garde tout le reste mot pour mot (texte, visuel, sources).`,
      "Si la consigne change le hook, mets le nouveau hook en premier dans hooks. Laisse autres_versions vide.",
      pairsText(v),
      "",
      "=== CONSIGNE DE L'AUTEUR ===",
      instruction,
      "",
      "=== POST ACTUEL ===",
      postText(post),
      notes ? `\n=== NOTES DE RECHERCHE DU POST ===\n${notes}` : null,
    ]),
    schema: PostSchema,
    maxTokens: 16000,
    effort: "medium",
    timeoutMs: Math.max(30000, deadline - Date.now() - 5000),
  });
  return { post: finish(platform, { ...data, autres_versions: [] }), costUsd };
}

// ---------- Déclinaison X d'un post LinkedIn ----------

export async function adaptToX({ post, notes, deadline }) {
  const voice = await loadVoice();
  const { data, costUsd } = await structuredCall({
    system: systemBlocks(voice),
    user: join([
      "Décline ce post LinkedIn pour X, selon le format X des règles de l'outil : même idée, même voix, sans copier-coller.",
      "Choisis entre un tweet seul et un thread de 4 à 8 tweets selon la matière. Garde uniquement des faits présents dans le post ou les notes.",
      "Visuel : adapte le brief au format X (16:9 ou carré). Sources : reprends celles du post.",
      pairsText(voice),
      "",
      "=== POST LINKEDIN ===",
      postText(post),
      notes ? `\n=== NOTES DE RECHERCHE DU POST ===\n${notes}` : null,
    ]),
    schema: PostSchema,
    maxTokens: 12000,
    effort: "medium",
    timeoutMs: Math.max(30000, deadline - Date.now() - 5000),
  });
  let result = finish("x", { ...data, autres_versions: [] });
  let cost = costUsd;
  if (blocking(result.checks).length && deadline - Date.now() > 70000) {
    const fixed = await fix({ platform: "x", post: result, voice, deadline });
    result = fixed.post;
    cost += fixed.costUsd;
  }
  return { post: result, costUsd: cost };
}
