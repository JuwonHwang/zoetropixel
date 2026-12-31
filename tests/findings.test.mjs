import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setLang } from "../src/i18n/i18n.js";
import { findingText } from "../src/app/studio/findings.js";

// The values engine/src/diagnose.rs puts in `args`, one finding per code
const ARGS = {
	"model.trunk_gap": { row: 17 },
	"model.mask_hidden": { shapes: [1, 3], res: 48 },
	"model.mask_overlap": { res: 48 },
	"model.eye_detail": { width: 6 },
	"clip.mask_flicker": { angle: 45, frames: "2, 4" },
	"model.empty": { at: ["0°", "90°"] },
	"model.cut": { res: 64, at: [{ angle: 0, sides: ["top", "left"] }] },
	"model.small": { tallest: 20, res: 64 },
	"model.ground": { px: 3, side: "above" },
	"model.axis": { x: "0.37", px: 8, side: "left" },
	"clip.cut": { clip: "walk", res: 64, at: [{ angle: 90, frames: "1–4", sides: ["bottom"] }] },
	"clip.seam": { clip: "walk", seam: 40, inner: 12 },
	"clip.sink": { clip: "walk", px: 2, frames: "3" },
	"clip.float": { clip: "walk", min: 3, max: 9 },
	"clip.move": { clip: "jump", bone: "root", d: "0.40", px: 12, t: "0.50", tol: "0.20", pct: 10 },
	"clip.joint": { clip: "walk", bones: "arm_l 0.12" },
	"clip.stretch": { clip: "walk", bone: "body", stretch: 4, t: 0.5 },
	"clip.reach": { clip: "walk", chain: "leg_l", t: 0.25, d: "1.20", reach: "0.90" },
};

test("every finding the engine makes has a sentence, and every value goes in", () => {
	const src = readFileSync(new URL("../engine/src/diagnose.rs", import.meta.url), "utf8");
	const codes = [...new Set([...src.matchAll(/Diag::(?:error|warning)\("([a-z._]+)"/g)].map((m) => m[1]))];
	assert.deepEqual(codes.sort(), Object.keys(ARGS).sort());
	// each finding is made with its values
	assert.equal([...src.matchAll(/Diag::(?:error|warning)\("/g)].length, [...src.matchAll(/\)\)\s*\.with\(json!/g)].length);
	for (const lang of ["en", "ko"]) {
		setLang(lang);
		for (const [code, args] of Object.entries(ARGS)) {
			const s = findingText({ code, args, message: "english" });
			assert.notEqual(s, "english", code);
			assert.doesNotMatch(s, /\{\w+\}|undefined/, `${lang} ${code}: ${s}`);
		}
	}
	setLang("ko");
	assert.match(findingText({ code: "model.cut", args: ARGS["model.cut"] }), /0° \(위쪽, 왼쪽\)/);
	// a finding without values (saved by an older version) keeps its message
	assert.equal(findingText({ code: "clip.seam", message: "old" }), "old");
	setLang("en");
});
