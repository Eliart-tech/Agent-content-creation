// Plume : interface (vanilla, sans build). Tout texte venu du modèle passe par textContent.
import { checkPost, splitTweets, xLength, TYPES } from "/checks.mjs";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const PASS_KEY = "plume-pass";
const PLATFORM = { linkedin: "LinkedIn", x: "X" };
const STATUS = { brouillon: "Brouillon", valide: "Validé", publie: "Publié" };
const posts = new Map(); // cache des posts ouverts

// ---------- Outils ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// replaceChildren écrirait « null » en texte : on filtre comme h().
function put(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

async function api(path, body) {
  const opts = { method: body ? "POST" : "GET", headers: {} };
  const pass = localStorage.getItem(PASS_KEY);
  if (pass) opts.headers["x-app-password"] = pass;
  if (body) {
    opts.headers["content-type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api/${path}`, opts);
  } catch {
    throw new Error("Serveur injoignable. Vérifie ta connexion.");
  }
  const data = await res.json().catch(() => ({ error: `Erreur ${res.status}` }));
  if (res.status === 401) {
    showLock();
    throw Object.assign(new Error(data.error || "Mot de passe requis."), { locked: true });
  }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  let el = $(".toast");
  if (!el) document.body.append((el = h("div", { class: "toast", role: "status" })));
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 1800);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copié");
  } catch {
    toast("Copie impossible : sélectionne le texte à la main");
  }
}

const typeName = (type, niveau) => `${TYPES[type] || type}${type === "tips" && niveau ? ` niv. ${niveau}` : ""}`;
const typeBadge = (type, niveau) => h("span", { class: `badge ${type}`, text: typeName(type, niveau) });
const money = (usd) => (usd ? `≈ ${usd.toFixed(2).replace(".", ",")} $` : "");
const dateFr = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });

// ---------- Navigation ----------

let locked = false;

function showView(name) {
  for (const v of $$(".view")) v.hidden = v.id !== `view-${name}`;
  const nav = name === "post" ? "historique" : name;
  for (const a of $$(".tabs a")) {
    if (a.dataset.nav === nav) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

function showLock() {
  locked = true;
  showView("lock");
  $("#lock-pass").focus();
}

async function route() {
  if (locked) return showLock();
  const [name, id] = (location.hash.slice(1) || "ecrire").split("/");
  if (name === "post" && id) {
    showView("post");
    return openPost(id);
  }
  const view = ["ecrire", "historique", "voix"].includes(name) ? name : "ecrire";
  showView(view);
  if (view === "historique") loadHistory();
  if (view === "voix") loadVoiceSettings();
}

async function loadStatus() {
  const el = $("#status");
  try {
    const s = await api("status");
    el.className = `status${!s.hasKey ? " bad" : s.voiceSource === "exemple" ? " warn" : ""}`;
    el.textContent = !s.hasKey ? "Clé API absente" : s.voiceSource === "exemple" ? "Voix : exemple" : "Voix : la tienne";
    $("#voice-banner").hidden = s.voiceSource !== "exemple";
    if (s.storage === "temporaire") el.textContent += " · stockage temporaire";
  } catch (e) {
    if (!e.locked) {
      el.className = "status bad";
      el.textContent = "Hors ligne";
    }
  }
}

// ---------- Écrire ----------

const composer = $("#composer");
const results = $("#results");

function mode() {
  return composer.querySelector("input[name=mode]:checked").value;
}
function platform() {
  return composer.querySelector("input[name=platform]:checked").value;
}
function typeChoice() {
  const [type, niv] = $("#type").value.split("|");
  return { type: type || null, niveau: niv === "1" ? "0,5 à 1" : niv === "2" ? "2 à 3" : null };
}

composer.addEventListener("change", (e) => {
  if (e.target.name === "mode") {
    for (const el of $$("[data-mode]", composer)) el.hidden = el.dataset.mode !== mode();
  }
});

let busy = false;
async function withLoading(steps, fn) {
  if (busy) return;
  busy = true;
  $("#error").hidden = true;
  const box = $("#loading");
  const msg = $("#loading-msg");
  const sub = $("#loading-sub");
  const started = Date.now();
  let i = 0;
  msg.textContent = steps[0];
  const tick = () => {
    const s = Math.round((Date.now() - started) / 1000);
    i = Math.min(steps.length - 1, Math.floor(s / 25));
    msg.textContent = steps[i];
    sub.textContent = `${s} s · compte 1 à 3 minutes, tu peux rester sur la page.`;
  };
  tick();
  const timer = setInterval(tick, 1000);
  box.hidden = false;
  for (const b of $$("button", composer)) b.disabled = true;
  try {
    return await fn();
  } catch (e) {
    if (!e.locked) {
      $("#error").textContent = e.message;
      $("#error").hidden = false;
    }
  } finally {
    clearInterval(timer);
    box.hidden = true;
    for (const b of $$("button", composer)) b.disabled = false;
    busy = false;
  }
}

composer.addEventListener("submit", (e) => {
  e.preventDefault();
  if (mode() === "inspire") runInspire();
  else runVersions();
});
$("[data-action=direct]").addEventListener("click", () => runWrite({ version: null }));

function subjectValue() {
  const s = $("#subject").value.trim();
  if (!s) {
    $("#subject").focus();
    toast("Donne d'abord un sujet");
  }
  return s;
}

async function runInspire() {
  const data = await withLoading(["Je fais la veille des 7 derniers jours…", "Je choisis 5 pistes dans ta voix…"], () =>
    api("inspire", { platform: platform(), envie: $("#envie").value.trim() }),
  );
  if (data) renderPistes(data);
}

async function runVersions() {
  const subject = subjectValue();
  if (!subject) return;
  const { type, niveau } = typeChoice();
  const p = platform();
  const data = await withLoading(["Je lis ton sujet…", "Je prépare 3 versions…"], () => api("versions", { platform: p, subject, type, niveau }));
  if (data) renderVersions(data, { platform: p, subject, type, niveau });
}

async function runWrite({ version, answers = "", research = null, ctx = null }) {
  const c = ctx || { platform: platform(), subject: subjectValue(), ...typeChoice() };
  if (!c.subject) return;
  const post = await withLoading(["Je vérifie les faits…", "J'écris le post dans ta voix…", "Je relis : interdits, longueur, vocabulaire…"], () =>
    api("write", { platform: c.platform, subject: c.subject, type: c.type, niveau: c.niveau, version, answers, research }),
  );
  if (post) {
    posts.set(post.id, post);
    location.hash = `#post/${post.id}`;
  }
}

function renderPistes(data) {
  put(results, 
    h("div", { class: "choices" },
      h("div", { class: "choices-head" }, h("h2", { class: "h2", text: "5 pistes" }), h("span", { class: "muted", text: money(data.costUsd) })),
      data.pistes.map((p, i) => {
        const reco = data.reco?.numero === i + 1;
        return h("article", { class: `choice${reco ? " reco" : ""}` },
          h("div", { class: "choice-head" }, h("span", { class: "letter", text: String(i + 1) }), typeBadge(p.type, p.niveau), reco && h("span", { class: "badge reco", text: "Ma reco" })),
          h("p", { class: "hook", text: p.hook }),
          h("p", { text: p.angle }),
          h("p", { class: "muted", text: p.matiere }),
          p.question && h("p", {}, h("strong", { text: "À te demander : " }), p.question),
          reco && data.reco.pourquoi && h("p", { class: "why", text: data.reco.pourquoi }),
          h("div", { class: "actions" }, h("button", { class: `btn ${reco ? "primary" : ""}`, type: "button", text: "Développer cette piste", onclick: () => developPiste(p) })),
        );
      }),
      data.sources?.length ? h("details", { class: "card" }, h("summary", { text: `Sources de la veille (${data.sources.length})` }), sourceList(data.sources)) : null,
    ),
  );
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function developPiste(p) {
  $("#subject").value = [p.angle, p.matiere, p.question ? `Question à me poser : ${p.question}` : null].filter(Boolean).join("\n");
  // Tips : niveau 2 ou 3 → « 2 à 3 », sinon « 0,5 à 1 ».
  $("#type").value = p.type === "tips" ? (/[23]/.test(p.niveau || "") ? "tips|2" : "tips|1") : p.type;
  composer.querySelector("input[name=mode][value=sujet]").checked = true;
  composer.dispatchEvent(new Event("change"));
  for (const el of $$("[data-mode]", composer)) el.hidden = el.dataset.mode !== "sujet";
  runVersions();
}

function renderVersions(data, ctx) {
  put(results, 
    h("div", { class: "choices" },
      h("div", { class: "choices-head" }, h("h2", { class: "h2", text: "3 versions" }), h("span", { class: "muted", text: money(data.costUsd) })),
      data.versions.map((v) => {
        const reco = data.reco?.lettre === v.lettre;
        const answers = v.questions?.length ? h("textarea", { rows: 3, "aria-label": `Tes réponses pour la version ${v.lettre}`, placeholder: "Tes réponses, en vrac (même un vocal transcrit)…" }) : null;
        return h("article", { class: `choice${reco ? " reco" : ""}` },
          h("div", { class: "choice-head" }, h("span", { class: "letter", text: v.lettre }), typeBadge(v.type, v.niveau), reco && h("span", { class: "badge reco", text: "Ma reco" })),
          h("p", { class: "hook", text: v.hook }),
          h("p", { text: v.angle }),
          v.plan?.length > 0 && h("ol", {}, v.plan.map((l) => h("li", { text: l }))),
          v.manque?.length > 0 && h("div", {}, h("div", { class: "small-title", text: "Il manque" }), h("ul", {}, v.manque.map((l) => h("li", { text: l })))),
          v.questions?.length > 0 && h("div", {}, h("div", { class: "small-title", text: "Pour l'écrire sans rien inventer" }), h("ul", {}, v.questions.map((q) => h("li", { text: q }))), answers),
          reco && data.reco.pourquoi && h("p", { class: "why", text: data.reco.pourquoi }),
          h("div", { class: "actions" },
            h("button", {
              class: `btn ${reco ? "primary" : ""}`,
              type: "button",
              text: `Écrire la version ${v.lettre}`,
              onclick: () => runWrite({ version: v, answers: answers?.value || "", research: data.research?.notes ? data.research : null, ctx }),
            }),
          ),
        );
      }),
    ),
  );
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function sourceList(sources) {
  return h("ul", { class: "list" }, sources.map((s) => h("li", {}, /^https?:\/\//.test(s.url) ? h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", text: s.titre || s.url }) : s.titre)));
}

// ---------- Post ----------

async function openPost(id) {
  const root = $("#post");
  let post = posts.get(id);
  if (!post) {
    put(root, h("p", { class: "muted", text: "Chargement…" }));
    try {
      post = await api(`post?id=${encodeURIComponent(id)}`);
      posts.set(id, post);
    } catch (e) {
      if (!e.locked) put(root, h("p", { class: "banner err", text: e.message }));
      return;
    }
  }
  renderPost(post);
}

function checksList(result) {
  const items = result.issues.length ? result.issues : [{ level: "ok", message: "Rien à signaler : longueur, interdits et format sont bons." }];
  return items.map((i) => h("li", { class: i.level, text: i.message }));
}

function renderPost(post) {
  const root = $("#post");
  const isX = post.platform === "x";
  const editor = h("textarea", { class: "editor", "aria-label": "Texte du post", spellcheck: "true" });
  editor.value = post.texte;
  const meter = h("div", { class: "meter" });
  const checks = h("ul", { class: "checks", "aria-live": "polite" });
  const tweets = h("div", { class: "tweets" });
  const saveBtn = h("button", { class: "btn", type: "button", text: "Enregistrer", disabled: true });
  const busyLine = h("div", { class: "inline-loading", hidden: true }, h("span", { class: "spinner" }), h("span", { text: "" }));

  function refresh() {
    const r = checkPost(post.platform, editor.value, post.type);
    if (isX) {
      const parts = splitTweets(editor.value);
      put(meter, h("span", { text: `${parts.length} tweet${parts.length > 1 ? "s" : ""}` }), h("span", { text: "sépare les tweets par une ligne ---" }));
      put(tweets, 
        ...parts.map((t, i) => {
          const len = xLength(t);
          return h("div", { class: "tweet" }, t, h("footer", {}, h("span", { class: len > 280 ? "over" : "", text: `${i + 1}/${parts.length} · ${len}/280` }), h("button", { class: "btn ghost small", type: "button", text: "Copier", onclick: () => copy(t) })));
        }),
      );
    } else {
      put(meter, h("span", { text: `${editor.value.trim().length} caractères` }), h("span", { text: "cible 1 200 à 2 000" }));
    }
    put(checks, ...checksList(r));
    saveBtn.disabled = editor.value === post.texte;
  }
  editor.addEventListener("input", refresh);

  async function act(label, fn) {
    busyLine.hidden = false;
    busyLine.lastChild.textContent = label;
    for (const b of $$("button", root)) b.disabled = true;
    try {
      return await fn();
    } catch (e) {
      if (!e.locked) toast(e.message);
    } finally {
      busyLine.hidden = true;
      for (const b of $$("button", root)) b.disabled = false;
      refresh();
    }
  }

  const update = (next) => {
    posts.set(next.id, next);
    renderPost(next);
  };

  const save = () => act("J'enregistre…", async () => update(await api("save", { id: post.id, texte: editor.value })));
  saveBtn.addEventListener("click", save);
  const setStatus = (status) => act("J'enregistre…", async () => {
    update(await api("save", { id: post.id, texte: editor.value, status }));
    toast(`Marqué ${STATUS[status].toLowerCase()}`);
  });

  const instruction = h("input", { type: "text", placeholder: "Ex. : plus court, un exemple retail, enlève l'emoji…", "aria-label": "Consigne de retouche" });
  const reviseWith = (text) => {
    if (!text.trim()) return instruction.focus();
    act("Je retouche…", async () => {
      if (editor.value !== post.texte) await api("save", { id: post.id, texte: editor.value });
      update(await api("revise", { id: post.id, instruction: text }));
      toast("Retouché");
    });
  };
  const QUICK = ["Plus court", "Plus parlé, plus naturel", "Un hook plus fort", "Une touche d'humour en plus", "Plus concret, un exemple terrain"];

  const pairEcrit = h("input", { placeholder: "Écrit", "aria-label": "Mot trop écrit" });
  const pairParle = h("input", { placeholder: "Parlé", "aria-label": "Version parlée" });
  const addPair = async (e) => {
    e.preventDefault();
    try {
      await api("pairs", { ecrit: pairEcrit.value, parle: pairParle.value });
      pairEcrit.value = pairParle.value = "";
      toast("Ajouté au vocabulaire");
    } catch (err) {
      if (!err.locked) toast(err.message);
    }
  };

  const v = post.visuel || {};
  put(root, 
    h("div", { class: "post-head" },
      h("h1", { class: "h1", text: `Post ${PLATFORM[post.platform]}` }),
      typeBadge(post.type, post.niveau),
      h("span", { class: `badge ${post.status}`, text: STATUS[post.status] || post.status }),
      h("span", { class: "muted", text: money(post.costUsd) }),
    ),
    post.autoFixed ? h("p", { class: "banner ok", text: "Relu et corrigé automatiquement une fois avant de te le montrer." }) : null,
    h("div", { class: "post-grid" },
      h("div", { class: "view" },
        post.hooks?.length > 1 && h("section", { class: "card" },
          h("h2", { class: "h2", text: "Hooks au choix" }),
          h("ul", { class: "hooks" }, post.hooks.map((hk, i) => h("li", {}, h("span", { text: hk }), i > 0 && h("button", {
            class: "btn ghost small",
            type: "button",
            text: "Utiliser",
            onclick: () => {
              const parts = editor.value.split(/\n\s*\n/);
              parts[0] = hk;
              editor.value = parts.join("\n\n");
              refresh();
              toast("Hook remplacé : pense à enregistrer");
            },
          })))),
        ),
        h("section", { class: "card" },
          editor,
          meter,
          isX && tweets,
          checks,
          h("div", { class: "actions" },
            h("button", { class: "btn primary", type: "button", text: "Copier le texte", onclick: () => copy(editor.value) }),
            saveBtn,
            post.status !== "valide" && post.status !== "publie" && h("button", { class: "btn", type: "button", text: "Valider", onclick: () => setStatus("valide") }),
            post.status !== "publie" && h("button", { class: "btn", type: "button", text: "Marquer publié", onclick: () => setStatus("publie") }),
            !isX && h("button", {
              class: "btn",
              type: "button",
              text: "Décliner pour X",
              onclick: () => act("Je décline pour X…", async () => {
                const x = await api("adapt-x", { id: post.id });
                posts.set(x.id, x);
                location.hash = `#post/${x.id}`;
              }),
            }),
          ),
          busyLine,
        ),
        h("section", { class: "card" },
          h("h2", { class: "h2", text: "Retoucher" }),
          h("form", { class: "pair-form", onsubmit: (e) => { e.preventDefault(); reviseWith(instruction.value); } },
            instruction, h("button", { class: "btn", type: "submit", text: "Retoucher" })),
          h("div", { class: "chips" }, QUICK.map((q) => h("button", { class: "chip", type: "button", text: q, onclick: () => reviseWith(q) }))),
          h("h2", { class: "h2", style: "margin-top:18px", text: "Un mot trop écrit ?" }),
          h("p", { class: "hint", text: "Ajoute la paire : l'agent l'appliquera aux prochains posts." }),
          h("form", { class: "pair-form", onsubmit: addPair }, pairEcrit, h("span", { "aria-hidden": "true", text: "→" }), pairParle, h("button", { class: "btn", type: "submit", text: "Ajouter" })),
        ),
        post.autres_versions?.length ? h("section", { class: "card" }, h("h2", { class: "h2", text: "Autres versions possibles" }), h("ul", { class: "list" }, post.autres_versions.map((a) => h("li", { text: a })))) : null,
        post.revisions?.length ? h("details", { class: "card" }, h("summary", { text: `Versions précédentes (${post.revisions.length})` }),
          post.revisions.map((r) => h("div", { class: "rev" }, h("strong", { text: `${dateFr(r.at)} · ${r.note}` }), h("pre", { text: r.texte })))) : null,
      ),
      h("aside", { class: "side" },
        post.a_trancher?.length ? h("section", { class: "card" }, h("h2", { class: "h2", text: "Tes 10 % à trancher" }), h("ul", { class: "list" }, post.a_trancher.map((a) => h("li", { text: a })))) : null,
        h("section", { class: "card" },
          h("h2", { class: "h2", text: "Visuel" }),
          h("dl", { class: "brief" },
            [["Type", v.type], ["On voit", v.ce_qu_on_voit], ["Cadrage", v.cadrage], ["Texte", v.texte_incruste], ["Plan B", v.plan_b], ["Texte alt.", v.texte_alternatif]]
              .filter(([, val]) => val)
              .map(([k, val]) => [h("dt", { text: k }), h("dd", { text: val })]),
          ),
        ),
        post.a_taguer?.length ? h("section", { class: "card" }, h("h2", { class: "h2", text: "À taguer" }), h("ul", { class: "list" }, post.a_taguer.map((a) => h("li", { text: a })))) : null,
        post.premier_commentaire ? h("section", { class: "card" }, h("h2", { class: "h2", text: "Premier commentaire" }), h("p", { style: "margin:0 0 8px;white-space:pre-wrap", text: post.premier_commentaire }), h("button", { class: "btn small", type: "button", text: "Copier", onclick: () => copy(post.premier_commentaire) })) : null,
        post.sources?.length ? h("section", { class: "card" }, h("h2", { class: "h2", text: "Sources vérifiées" }), sourceList(post.sources)) : null,
        h("details", { class: "card" }, h("summary", { text: "Sujet de départ" }), h("p", { style: "white-space:pre-wrap", text: post.subject }), post.answers && h("p", { class: "muted", style: "white-space:pre-wrap", text: `Tes réponses : ${post.answers}` })),
        h("button", {
          class: "btn danger",
          type: "button",
          text: "Supprimer ce post",
          onclick: async () => {
            if (!confirm("Supprimer ce post ?")) return;
            await act("Je supprime…", () => api("delete", { id: post.id }));
            posts.delete(post.id);
            location.hash = "#historique";
          },
        }),
      ),
    ),
  );
  refresh();
  window.scrollTo({ top: 0 });
}

// ---------- Historique ----------

async function loadHistory() {
  const root = $("#history");
  put(root, h("p", { class: "muted", text: "Chargement…" }));
  try {
    const list = await api("posts");
    if (!list.length) return put(root, h("p", { class: "card empty", text: "Aucun post pour l'instant. Va dans « Écrire »." }));
    put(root, 
      h("div", { class: "history" },
        list.map((p) => h("a", { href: `#post/${p.id}` },
          h("span", { class: "date", text: `${dateFr(p.createdAt)} · ${PLATFORM[p.platform]}` }),
          h("span", { class: "hk", text: p.hook }),
          h("span", { class: "tags" }, typeBadge(p.type, p.niveau), h("span", { class: `badge ${p.status}`, text: STATUS[p.status] || p.status })),
        )),
      ),
    );
  } catch (e) {
    if (!e.locked) put(root, h("p", { class: "banner err", text: e.message }));
  }
}

// ---------- Voix ----------

const SOURCE_TEXT = {
  reglages: "Voix utilisée : la tienne, enregistrée dans l'outil.",
  fichier: "Voix utilisée : le fichier local voice/voix.md. Ce que tu enregistres ici passe devant.",
  exemple: "Voix utilisée : l'exemple générique. Colle ton skill ci-dessous.",
};

function renderPairs(pairs) {
  put($("#pairs"), 
    ...(pairs.length
      ? pairs.map((p) => h("li", {}, h("span", {}, h("s", { text: p.ecrit }), " → ", h("strong", { text: p.parle })), h("button", {
          class: "btn ghost small",
          type: "button",
          text: "Retirer",
          "aria-label": `Retirer ${p.ecrit}`,
          onclick: async () => renderPairs((await api("pairs/delete", { ecrit: p.ecrit })).pairs),
        })))
      : [h("li", { class: "muted", text: "Aucune paire ajoutée. Celles du skill s'appliquent déjà." })]),
  );
}

async function loadVoiceSettings() {
  try {
    const s = await api("settings");
    $("#voice-text").value = s.voice;
    $("#veille").value = s.veille;
    $("#voice-source").textContent = SOURCE_TEXT[s.voiceSource] || "";
    renderPairs(s.pairs);
  } catch (e) {
    if (!e.locked) toast(e.message);
  }
}

$("#voice-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const s = await api("settings", { voice: $("#voice-text").value, veille: $("#veille").value });
    $("#voice-source").textContent = SOURCE_TEXT[s.voiceSource] || "";
    toast("Voix enregistrée");
    loadStatus();
  } catch (err) {
    if (!err.locked) toast(err.message);
  }
});

$("#pair-form-voice").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    renderPairs((await api("pairs", { ecrit: f.ecrit.value, parle: f.parle.value })).pairs);
    f.reset();
  } catch (err) {
    if (!err.locked) toast(err.message);
  }
});

// ---------- Mot de passe ----------

$("#lock-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  localStorage.setItem(PASS_KEY, $("#lock-pass").value);
  locked = false;
  try {
    await api("status");
    $("#lock-err").hidden = true;
    await loadStatus();
    route();
  } catch (err) {
    $("#lock-err").textContent = "Mot de passe incorrect.";
    $("#lock-err").hidden = false;
  }
});

window.addEventListener("hashchange", route);
loadStatus().then(route);
