import test from "node:test";
import assert from "node:assert/strict";
import { checkLinkedIn, checkX, splitTweets, xLength } from "../public/checks.mjs";

const rules = (r) => r.issues.map((i) => i.rule);
const filler = (n) => "Une phrase simple et parlée.\n".repeat(Math.ceil(n / 29)).slice(0, n);

test("un post propre passe sans erreur", () => {
  const text = `Votre assistant IA répond à côté.\n\n${filler(1300)}\n\n#IA #RAG #Agents`;
  const r = checkLinkedIn(text, "tips");
  assert.deepEqual(r.issues.filter((i) => i.level === "erreur"), []);
});

test("tirets, tics, liens et longueur sont des erreurs", () => {
  const text = `Dans un monde où tout change — vite.\n\nhttps://exemple.fr\n\n${filler(2100)}\n#IA #RAG #Agents`;
  const r = rules(checkLinkedIn(text, "analyse"));
  for (const rule of ["tirets", "tics", "lien", "longueur"]) assert.ok(r.includes(rule), rule);
});

test("une citation entre guillemets échappe à la liste noire", () => {
  const text = `Ma liste noire : « Dans un monde où », « game changer ».\n\n${filler(1300)}\n#IA #Agents #Agents`;
  assert.ok(!rules(checkLinkedIn(text, "storytelling")).includes("tics"));
});

test("la note de source avec astérisque peut contenir un lien", () => {
  const text = `Hook.\n\n${filler(1300)}\n\n*: Source, https://arxiv.org/abs/2409.13731\n\n#IA #RAG #Agents`;
  assert.ok(!rules(checkLinkedIn(text, "tips")).includes("lien"));
});

test("les majuscules d'insistance sont réservées au storytelling", () => {
  const text = `Il faut PARLER.\n\n${filler(1300)}\n#IA #RAG #Agents`;
  assert.ok(rules(checkLinkedIn(text, "tips")).includes("majuscules"));
  assert.ok(!rules(checkLinkedIn(text, "storytelling")).includes("majuscules"));
  assert.ok(!rules(checkLinkedIn(`Le ROI du RAG pour une PME, chez #NVIDIA.\n\n${filler(1300)}\n#IA #RAG #Agents`, "tips")).includes("majuscules"));
});

test("X : découpage du thread et limite de 280", () => {
  const thread = ["Premier tweet.", "x".repeat(281), "Trois.", "Quatre."].join("\n---\n");
  assert.equal(splitTweets(thread).length, 4);
  const r = checkX(thread, "tips");
  assert.ok(rules(r).includes("longueur"));
  assert.equal(xLength("Salut 😅"), 8);
});
