// Fausse API Claude pour tester l'outil de bout en bout sans clé ni coût.
// Usage : node test/mock-anthropic.mjs 4010, puis ANTHROPIC_BASE_URL=http://127.0.0.1:4010 npm start
import http from "node:http";
import fs from "node:fs";

const filler = "Une phrase courte, parlée, avec un exemple concret.\n".repeat(26);
const linkedin = (dash) =>
  `Votre assistant IA répond juste en démo et à côté en prod.\n\nEt non, ce n'est pas le modèle. C'est l'architecture${dash ? " — vraiment" : ""}.\n\n${filler}\nEt chez vous, plutôt tas n°1 ou tas n°2 ?\n\n*: Source de démonstration.\n\n#IA #RAG #Agents`;
const thread = ["Votre RAG répond juste en démo et faux en prod ?", "Le problème vient rarement du modèle.", "Écrivez 30 vraies questions de vos équipes.", "Classez-les en deux tas et testez.", "Démarrez hybride. Et vous, quel tas ?"].join("\n---\n");

function post(platform, dash) {
  return {
    type: "tips",
    niveau: "2",
    hooks: ["Votre assistant IA répond juste en démo et à côté en prod.", "RAG ou KAG : comment choisir ?", "30 questions suffisent pour trancher."],
    texte: platform === "x" ? thread : linkedin(dash),
    visuel: { type: "Schéma", ce_qu_on_voit: "Deux tas de questions", cadrage: "Carré", texte_incruste: "RAG ou KAG ?", plan_b: "Capture d'un outil", texte_alternatif: "Schéma en deux colonnes" },
    a_taguer: [],
    premier_commentaire: "Le papier : https://arxiv.org/abs/0000.00000",
    a_trancher: ["Garder l'emoji du café ?"],
    sources: [{ titre: "Page de démonstration", url: "https://example.com/demo" }],
    autres_versions: [],
  };
}

const canned = {
  pistes: () => ({
    pistes: [
      { type: "analyse", niveau: null, angle: "Une annonce de la semaine, lue avec des lunettes business.", hook: "Votre concurrent vient de diviser son coût IA par 20.", matiere: "Annonce datée du 8 décembre (source de démonstration).", question: null },
      { type: "analyse", niveau: null, angle: "Une étude chiffrée sur l'adoption.", hook: "La moitié des POC ne passent jamais en prod.", matiere: "Étude de démonstration.", question: null },
      { type: "tips", niveau: "0,5", angle: "Tester un agent comme un client.", hook: "Avez-vous déjà testé votre site avec un agent ?", matiere: "Méthode en 4 étapes.", question: null },
      { type: "tips", niveau: "2", angle: "RAG ou KAG : comment choisir.", hook: "Votre assistant retrouve votre politique de retour. Pas plus.", matiere: "Méthode des 30 questions.", question: null },
      { type: "storytelling", niveau: null, angle: "Le dirigeant qui a dit non à l'IA en atelier.", hook: "Il a croisé les bras dès la première slide.", matiere: "Un souvenir d'atelier.", question: "Quel est le dernier atelier où un dirigeant a dit non ?" },
    ],
    reco: { numero: 4, pourquoi: "Aucun tips niveau 2 cette semaine." },
  }),
  versions: () => ({
    versions: ["A", "B", "C"].map((l, i) => ({
      lettre: l,
      type: ["storytelling", "analyse", "tips"][i],
      niveau: i === 2 ? "2" : null,
      angle: `Angle ${l} du sujet.`,
      hook: `Hook de la version ${l}.`,
      plan: ["Ouverture", "Bascule", "Leçon"],
      manque: i === 0 ? ["Une anecdote réelle"] : [],
      questions: i === 0 ? ["Où et quand ?", "Que s'est-il passé ?", "Qu'en as-tu retenu ?"] : [],
    })),
    reco: { lettre: "C", pourquoi: "La matière est déjà là." },
  }),
};

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      const user = JSON.stringify(body.messages || []);
      // MOCK_LOG=fichier : note le nombre d'images reçues, pour vérifier l'envoi des médias.
      if (process.env.MOCK_LOG) {
        const images = (body.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "image").length;
        fs.appendFileSync(process.env.MOCK_LOG, JSON.stringify({ tools: Boolean(body.tools), images }) + "\n");
      }
      let content;
      if (body.tools) {
        content = [
          { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "demo" } },
          { type: "web_search_tool_result", tool_use_id: "srv_1", content: [{ type: "web_search_result", url: "https://example.com/demo", title: "Page de démonstration", encrypted_content: "x", page_age: null }] },
          { type: "text", text: "Fait vérifié de démonstration, daté du 8 décembre.", citations: [{ type: "web_search_result_location", url: "https://example.com/demo", title: "Page de démonstration", cited_text: "demo", encrypted_index: "x" }] },
        ];
      } else {
        const props = body.output_config?.format?.schema?.properties || {};
        let data;
        if (props.pistes) data = canned.pistes();
        else if (props.versions) data = canned.versions();
        else {
          const x = user.includes("pour X") || user.includes("post X");
          // Premier jet avec un tiret cadratin : l'outil doit le corriger seul.
          data = post(x ? "x" : "linkedin", !user.includes("Retouche ce post") && !x);
          if (user.includes("Plus court")) data.texte = data.texte.replace(filler, filler.slice(0, filler.length / 2));
        }
        content = [{ type: "text", text: JSON.stringify(data) }];
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "msg_demo", type: "message", role: "assistant", model: body.model, content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 9000, output_tokens: 1200, server_tool_use: body.tools ? { web_search_requests: 1 } : undefined } }));
    });
  })
  .listen(Number(process.argv[2]) || 4010, "127.0.0.1");
