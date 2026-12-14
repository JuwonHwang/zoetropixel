// Stand-in agent output for the pipeline tests: the asset document after each stage of the request
// "a frog in a yellow raincoat; idle 1 s loop, jump 1 s once". Run `node tests/fixtures/engine/build.mjs`
// to rewrite the JSON files next to this script.
import { writeFileSync } from "node:fs";
import { createKit, st, m } from "../../../src/engine/kit.mjs";

function frog({ idle = false, jump = false, heavy = false } = {}) {
	const k = createKit("frog", { desc: "A frog in a yellow raincoat", size: 2.6, pivot: [0.5, 0.9] });
	k.bone("root", [0, 0, 0], { tip: [0, 1, 0] });
	k.bone("body", [0, 0.3, 0], { parent: "root", tip: [0, 0.9, 0] });
	k.bone("head", [0, 0.85, 0.02], { parent: "body", tip: [0, 1.3, 0.02] });
	k.bone("legL", [0.26, 0.28, 0], { parent: "root", tip: [0.3, 0, 0.12] });
	k.bone("legR", [-0.26, 0.28, 0], { parent: "root", tip: [-0.3, 0, 0.12] });
	k.bone("armL", [0.36, 0.72, 0.05], { parent: "body", tip: [0.5, 0.42, 0.1] });
	k.bone("armR", [-0.36, 0.72, 0.05], { parent: "body", tip: [-0.5, 0.42, 0.1] });
	k.mat("coat", "cloth", "#f2c230");
	k.mat("skin", "skin", "#4f9d3a");
	k.mat("belly", "skin", "#cfe08a");
	k.mat("eye", "flat", "#1b1726");
	k.mat("boot", "matte", "#c2452d");
	k.group("coat", 0.06);
	k.group("skin", 0.05);
	k.shape("body", "coat", k.cone(0.62, 0.46, 0.3, 0.08), { group: "coat", pos: [0, 0.56, 0], name: "coat" });
	k.shape("head", "skin", k.ell(0.4, 0.3, 0.36), { group: "skin", pos: [0, 1.02, 0.03], name: "head" });
	k.shape("head", "coat", k.cone(0.34, 0.44, 0.12, 0.06), { group: "coat", pos: [0, 1.26, -0.06], name: "hood" });
	k.shape("head", "skin", k.sphere(0.12), { group: "skin", pos: [0.2, 1.24, 0.2], mirror: true, name: "eye bump" });
	k.shape("head", "eye", k.sphere(0.06), { group: "eyes", pos: [0.2, 1.25, 0.3], mirror: true, landmark: [1, 2], name: "eye" });
	k.shape("head", "belly", k.ell(0.26, 0.1, 0.1), { group: "skin", pos: [0, 0.92, 0.3], name: "mouth" });
	k.shape("legL", "skin", k.cap([0.26, 0.3, 0], [0.3, 0.1, 0.08], 0.11, 0.09), { group: "skin", mirror: true, name: "leg" });
	k.shape("legL", "boot", k.ell(0.14, 0.1, 0.2), { group: "boots", pos: [0.3, 0.1, 0.12], mirror: true, name: "boot" });
	k.shape("armL", "coat", k.cap([0.36, 0.72, 0.05], [0.5, 0.46, 0.1], 0.1, 0.08), { group: "coat", mirror: true, name: "sleeve" });
	k.shape("armL", "skin", k.sphere(0.08), { group: "hands", pos: [0.52, 0.4, 0.11], mirror: true, name: "hand" });
	if (idle)
		k.clip("idle", { duration: 1, loop: true, desc: "Stands and breathes" }, [
			k.key(0, { body: st(1), head: m(0, 0, 0) }),
			k.key(0.5, { body: st(0.94), head: m(0, -0.02, 0) }),
		]);
	if (jump)
		k.clip("jump", { duration: 1, loop: false, desc: heavy ? "Jumps once and lands heavily" : "Jumps once" }, heavy
			? [
				k.key(0, { root: { pos: [0, 0, 0], stretch: 1 } }),
				k.key(0.2, { root: { pos: [0, 0, 0], stretch: 0.74 } }, { ease: "out" }),
				k.key(0.34, { root: { pos: [0, 0.3, 0], stretch: 1.2 } }, { ease: "in3" }),
				k.key(0.52, { root: { pos: [0, 0.8, 0], stretch: 1 } }, { ease: "out" }),
				k.key(0.68, { root: { pos: [0, 0, 0], stretch: 0.58 } }, { ease: "in3" }),
				k.key(0.84, { root: { pos: [0, 0, 0], stretch: 0.66 } }, { ease: "hold" }),
				k.key(1, { root: { pos: [0, 0, 0], stretch: 1 } }, { ease: "back" }),
			]
			: [
				k.key(0, { root: { pos: [0, 0, 0], stretch: 1 } }),
				k.key(0.2, { root: { pos: [0, 0, 0], stretch: 0.78 } }, { ease: "out" }),
				k.key(0.34, { root: { pos: [0, 0.3, 0], stretch: 1.2 } }, { ease: "in3" }),
				k.key(0.55, { root: { pos: [0, 0.8, 0], stretch: 1 } }, { ease: "out" }),
				k.key(0.76, { root: { pos: [0, 0, 0], stretch: 0.82 } }, { ease: "in3" }),
				k.key(1, { root: { pos: [0, 0, 0], stretch: 1 } }, { ease: "back" }),
			]);
	return k.asset;
}
const dir = new URL(".", import.meta.url);
const write = (name, a) => writeFileSync(new URL(name, dir), `${JSON.stringify(a, null, 1)}\n`);
write("frog-model.zpa.json", frog());
write("frog-idle.zpa.json", frog({ idle: true }));
write("frog-full.zpa.json", frog({ idle: true, jump: true }));
write("frog-heavy.zpa.json", frog({ idle: true, jump: true, heavy: true }));
