import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaOf, mediaSummary, mediaBlocks, mediaText } from "../lib/media.mjs";

const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD";

test("rien de joint : liste vide", () => {
  assert.deepEqual(mediaOf(undefined), []);
  assert.equal(mediaText([]), null);
});

test("image et vidéo valides : blocs pour Claude, résumé sans les images pleine taille", () => {
  const media = mediaOf([
    { kind: "image", name: "atelier.jpg", frames: [{ data: JPEG }], thumb: JPEG },
    { kind: "video", name: "demo.mp4", duration: 12.34, frames: [{ at: 2, data: JPEG }, { at: 8, data: JPEG }] },
  ]);
  const blocks = mediaBlocks(media);
  assert.equal(blocks.filter((b) => b.type === "image").length, 3);
  assert.equal(blocks[1].source.media_type, "image/jpeg");
  assert.ok(blocks.some((b) => b.type === "text" && b.text === "À 8 s :"));
  const summary = mediaSummary(media);
  assert.equal(summary[1].duration, 12.3);
  assert.ok(!("frames" in summary[0]));
  assert.match(mediaText(media), /Vidéo 2 jointe par l'auteur : « demo\.mp4 », 12\.3 s/);
});

test("refuse ce qui n'est pas un JPEG, un type inconnu ou trop de médias", () => {
  assert.throws(() => mediaOf([{ kind: "image", frames: [{ data: "iVBORw0KGgo" }] }]), /image invalide/);
  assert.throws(() => mediaOf([{ kind: "audio", frames: [{ data: JPEG }] }]), /type inconnu/);
  assert.throws(() => mediaOf([{ kind: "image", frames: [{ data: JPEG }, { data: JPEG }] }]), /nombre d'images/);
  const one = { kind: "image", frames: [{ data: JPEG }] };
  assert.throws(() => mediaOf([one, one, one, one, one]), /4 médias au plus/);
});
