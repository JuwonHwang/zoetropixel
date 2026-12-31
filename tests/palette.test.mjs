import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHexList, parseGpl, parsePaletteFile, toHexFile, toGpl, extractColors } from "../src/app/palette.js";
import { setLang } from "../src/i18n/i18n.js";

// node exposes the OS locale as navigator.language; pin English so assertions do not depend on the machine
setLang("en");

test("hex list: 6-digit colors in order with or without #, duplicates once", () => {
	assert.deepEqual(parseHexList("1a1c2c\n#5D275D, ff0000 #1a1c2c"), ["#1a1c2c", "#5d275d", "#ff0000"]);
});

test("hex list: Paint.NET .txt (; comments, AARRGGBB) and CSS #rrggbbaa; no colors from words or long numbers", () => {
	assert.deepEqual(parseHexList("; paint.net Palette File\n; defaced 2024123\n; Colors: 2\nFF112233\nff445566\n"), ["#112233", "#445566"]);
	assert.deepEqual(parseHexList("#11223380 // decaf\nbeaded deadbeefcafe 0a0b0c"), ["#112233", "#beaded", "#0a0b0c"]);
});

test("an empty .gpl is refused like an empty .hex", () => {
	assert.throws(() => parsePaletteFile("GIMP Palette\nName: Empty\n#\n", "e.gpl"), /No colors found/);
});

test(".gpl read/write round-trips", () => {
	const text = toGpl("Forest", ["#102030", "#ffeedd"]);
	assert.deepEqual(parseGpl(text), { name: "Forest", colors: ["#102030", "#ffeedd"] });
	assert.throws(() => parseGpl("hello"), /GIMP/);
});

test("format is detected from content; name falls back to the file name", () => {
	assert.deepEqual(parsePaletteFile(toHexFile(["#000000", "#ffffff"]), "C:\\p\\mono.hex"), { name: "mono", colors: ["#000000", "#ffffff"] });
	assert.equal(parsePaletteFile("GIMP Palette\n  0   0   0\tblack\n", "x.gpl").name, "x");
	assert.throws(() => parsePaletteFile("nothing", "a.txt"), /No colors found/);
});

test("extract from image: n distinct color clusters, transparent excluded, darkest first", () => {
	const px = [];
	for (let i = 0; i < 50; i++) px.push(250, 10, 10, 255);
	for (let i = 0; i < 50; i++) px.push(10, 10, 240, 255);
	for (let i = 0; i < 50; i++) px.push(0, 255, 0, 0);
	const c = extractColors(new Uint8ClampedArray(px), 2);
	assert.deepEqual(c, ["#0a0af0", "#fa0a0a"]);
	assert.deepEqual(extractColors(new Uint8ClampedArray([0, 0, 0, 0]), 4), []);
});
