// Images et vidéos jointes au sujet. Le navigateur les réduit en JPEG (une vidéo devient
// quelques images extraites) : le serveur vérifie, puis les passe à Claude en blocs image.

const MAX_MEDIA = 4;
const MAX_FRAMES = { image: 1, video: 8 };
const MAX_TOTAL_FRAMES = 20;
const MAX_FRAME_CHARS = 2_000_000;
const MAX_TOTAL_CHARS = 3_800_000; // une requête Vercel plafonne à 4,5 Mo
const MAX_THUMB_CHARS = 60_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const isJpeg = (s) => typeof s === "string" && s.startsWith("/9j/") && BASE64.test(s);

function fail(message) {
  return Object.assign(new Error(message), { status: 400 });
}

const seconds = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : null);

// Valide ce qu'envoie le navigateur. Rend [] si rien n'est joint.
export function mediaOf(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw fail("Médias illisibles.");
  if (raw.length > MAX_MEDIA) throw fail(`${MAX_MEDIA} médias au plus par sujet.`);
  let frames = 0;
  let chars = 0;
  return raw.map((m, i) => {
    const kind = m?.kind === "video" ? "video" : m?.kind === "image" ? "image" : null;
    if (!kind) throw fail(`Média ${i + 1} : type inconnu.`);
    const list = Array.isArray(m.frames) ? m.frames : [];
    if (!list.length || list.length > MAX_FRAMES[kind]) throw fail(`Média ${i + 1} : nombre d'images invalide.`);
    const cleanFrames = list.map((f) => {
      if (!isJpeg(f?.data) || f.data.length > MAX_FRAME_CHARS) throw fail(`Média ${i + 1} : image invalide ou trop lourde.`);
      chars += f.data.length;
      return { at: seconds(f.at), data: f.data };
    });
    frames += cleanFrames.length;
    if (frames > MAX_TOTAL_FRAMES || chars > MAX_TOTAL_CHARS) throw fail("Médias trop lourds : retires-en un.");
    return {
      kind,
      name: String(m.name || (kind === "video" ? "vidéo" : "image")).slice(0, 120),
      duration: kind === "video" ? seconds(m.duration) : null,
      thumb: isJpeg(m.thumb) && m.thumb.length <= MAX_THUMB_CHARS ? m.thumb : null,
      frames: cleanFrames,
    };
  });
}

// Ce qu'on garde avec le post : de quoi reconnaître le média, pas les images pleine taille.
export function mediaSummary(media) {
  return media.map(({ kind, name, duration, thumb }) => ({ kind, name, duration, thumb }));
}

function label(m, n) {
  return m.kind === "video"
    ? `Vidéo ${n} jointe par l'auteur : « ${m.name} »${m.duration ? `, ${m.duration} s` : ""}. Images extraites :`
    : `Image ${n} jointe par l'auteur : « ${m.name} »`;
}

// Liste lisible pour le texte de la demande.
export function mediaText(media) {
  if (!media.length) return null;
  return [
    "=== MÉDIAS JOINTS PAR L'AUTEUR ===",
    ...media.map((m, i) => `- ${label(m, i + 1).replace(/ Images extraites :$/, "")}`),
    "Ils sont placés au début de ce message et font partie du sujet. N'en tire que ce qu'on y voit clairement : ne devine ni nom, ni chiffre, ni lieu, ni date.",
    "Pour une vidéo, tu n'as que quelques images extraites : ni le son, ni ce qui y est dit. Ne prête aucune parole à la vidéo.",
    "Si un média peut servir de visuel au post, propose-le dans visuel (type « Ta photo » ou « Capture de ta vidéo », avec le moment à capturer).",
  ].join("\n");
}

// Blocs de contenu pour l'API Claude : une étiquette, puis l'image (ou les images d'une vidéo).
export function mediaBlocks(media) {
  const blocks = [];
  media.forEach((m, i) => {
    blocks.push({ type: "text", text: label(m, i + 1) });
    for (const f of m.frames) {
      if (m.kind === "video" && f.at !== null) blocks.push({ type: "text", text: `À ${f.at} s :` });
      blocks.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.data } });
    }
  });
  return blocks;
}
