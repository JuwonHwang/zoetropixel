import { test } from "node:test";
import assert from "node:assert/strict";
import { SUBJECTS, SETTINGS, MOODS, drawPick, phrase, randomBrief } from "../src/app/suggest.js";

test("suggest: every entry has English and Korean, and no list repeats an entry", () => {
	for (const list of [SUBJECTS, SETTINGS, MOODS]) {
		assert.ok(list.every((e) => e.length === 2 && e.every((s) => typeof s === "string" && s.trim())));
		assert.equal(new Set(list.map((e) => e[0])).size, list.length);
		assert.equal(new Set(list.map((e) => e[1])).size, list.length);
	}
});

test("suggest: rng 0 and just under 1 reach the first and last entries", () => {
	assert.deepEqual(drawPick(() => 0), { subject: SUBJECTS[0], setting: SETTINGS[0], mood: MOODS[0] });
	assert.deepEqual(drawPick(() => 0.999999), { subject: SUBJECTS.at(-1), setting: SETTINGS.at(-1), mood: MOODS.at(-1) });
});

test("suggest: every subject comes up with roughly equal frequency", () => {
	let seed = 12345;
	const rng = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
	const n = SUBJECTS.length * 400;
	const count = new Map();
	for (let i = 0; i < n; i++) {
		const s = drawPick(rng).subject[0];
		count.set(s, (count.get(s) ?? 0) + 1);
	}
	assert.equal(count.size, SUBJECTS.length);
	for (const c of count.values()) assert.ok(c > 300 && c < 500, `count ${c} is outside 300–500`);
});

test("suggest: wording in Korean and English", () => {
	const p = { subject: ["scientist", "과학자"], setting: ["in a cyberpunk city", "사이버펑크 도시의"], mood: ["sleepy", "졸린"] };
	assert.equal(phrase(p, "ko"), "사이버펑크 도시의 졸린 과학자");
	assert.equal(phrase(p, "en"), "a sleepy scientist in a cyberpunk city");
	assert.equal(phrase({ ...p, mood: ["elegant", "우아한"] }, "en"), "an elegant scientist in a cyberpunk city");
	assert.equal(randomBrief("ko", () => 0), "중세 판타지 세계의 명랑한 기사");
});
