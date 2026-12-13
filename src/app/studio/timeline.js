// Bottom area: transport (always visible) and the clip's tracks (keys, bones, effects) when opened.
// Key times are pose seconds; the ruler is output frames at 60 fps. Hit stops shift the two apart, so key
// positions go through poseToFrame (the same mapping the engine uses).
import { h, put } from "../state.js";
import { t } from "../../i18n/i18n.js";
import { ST, bus, cur, curClip, edit, poseToFrame, frameToPose, bottomOpen, savePrefs, EASES, fmt } from "./core.js";
import { seek, setPlaying, invalidate } from "./engine.js";
import { ibtn, icon, seg, select, contextMenu, popup } from "./widgets.js";
import { EFFECTS } from "./schema.js";

let root = null, actions = {};
export const setTimelineActions = (a) => (actions = a); // { pickClip, toggleBottom }
const frames = () => ST.out?.meta.frames ?? 1;
const LABEL_W = 148;

// ---------- Key operations (the same document edits the key fields make) ----------
export function keyTimes() {
	const c = curClip();
	// a key at the very end of the clip is shown on the last frame, the frame the engine renders it on
	const last = Math.max(0, Math.round(poseToFrame(c ?? { duration: 0 }, c?.duration ?? 0)) - 1);
	return (c?.keys ?? []).map((k) => Math.min(last, Math.round(poseToFrame(c, k.t))));
}
export function gotoKey(dir) {
	const ks = [...new Set(keyTimes())].sort((a, b) => a - b);
	if (!ks.length) return;
	const next = dir > 0 ? (ks.find((f) => f > ST.frame) ?? ks[0]) : ([...ks].reverse().find((f) => f < ST.frame) ?? ks.at(-1));
	selectKeyAtFrame(next);
	seek(next);
}
function selectKeyAtFrame(f) {
	const i = keyTimes().findIndex((x) => x === f);
	if (i >= 0 && i !== ST.sel.key) (ST.sel.key = i), bus.paint("inspector", "timeline");
}
export function selectKey(i, { bone = null, jump = true } = {}) {
	const c = curClip();
	if (!c?.keys[i]) return;
	ST.sel.key = i;
	if (bone !== null) ST.sel.poseBone = bone;
	if (jump) seek(poseToFrame(c, c.keys[i].t));
	bus.paint("inspector", "timeline");
}
// A new key at the playhead. It holds no bone values yet: the engine keeps one track per bone channel and
// skips keys without that channel, so the motion stays as it was until a value is set in the new key.
export function addKeyAtPlayhead(atFrame = ST.frame) {
	const c = curClip();
	if (!c) return;
	const tp = +Math.min(c.duration, frameToPose(c, atFrame)).toFixed(4);
	const same = c.keys.findIndex((k) => Math.abs(k.t - tp) < 1 / 120);
	if (same >= 0) return selectKey(same);
	let idx = c.keys.findIndex((k) => k.t > tp);
	if (idx < 0) idx = c.keys.length;
	edit((d) => d.clips[ST.clip].keys.splice(idx, 0, { t: tp, pose: {} }), { structural: true });
	ST.sel.key = idx;
	bus.paint("inspector", "timeline");
}
// The copy goes half way to the next key; without room for a separate time there is nothing to add
// a copy goes halfway to the next key; it needs two frames of room
export const canDuplicateKey = (c, i) => !!c?.keys[i] && (c.keys[i + 1]?.t ?? c.duration) - c.keys[i].t >= 2 / 60;
export function duplicateKey(i = ST.sel.key) {
	const c = curClip(), k = c?.keys[i];
	if (!canDuplicateKey(c, i)) return;
	const next = c.keys[i + 1]?.t ?? c.duration;
	const tp = +(k.t + (next - k.t) / 2).toFixed(4);
	edit((d) => d.clips[ST.clip].keys.splice(i + 1, 0, { ...structuredClone(k), t: tp }), { structural: true });
	ST.sel.key = i + 1;
	bus.paint("inspector", "timeline");
}
export function deleteKey(i = ST.sel.key) {
	const c = curClip();
	if (!c || c.keys.length < 2) return;
	edit((d) => d.clips[ST.clip].keys.splice(i, 1), { structural: true });
	ST.sel.key = Math.max(0, Math.min(i, c.keys.length - 2));
	bus.paint("inspector", "timeline");
}

// ---------- Transport ----------
function paintTransport() {
	if (!root) return;
	const a = cur(), m = ST.out?.meta;
	const clips = Object.keys(a?.doc.clips ?? {});
	const open = bottomOpen();
	put(root.querySelector(".zs-transport"),
		h("span", { className: "zs-clipsel", title: t("Animation shown in the viewport") }, icon("clip", 14), select(ST.clip ?? "", [["", t("Base pose")], ...clips], (v) => actions.pickClip?.(v || null), { title: t("Animation") })),
		h("span", { className: "zs-sep" }),
		ibtn("prevKey", `${t("Previous key")} (⇧←)`, () => gotoKey(-1), { disabled: !ST.clip }),
		ibtn("stepL", `${t("Previous frame")} (←)`, () => seek(ST.frame - 1), { disabled: frames() < 2 }),
		ibtn(ST.playing ? "pause" : "play", `${ST.playing ? t("Pause") : t("Play")} (Space)`, () => setPlaying(!ST.playing), { cls: "play", disabled: frames() < 2 }),
		ibtn("stepR", `${t("Next frame")} (→)`, () => seek(ST.frame + 1), { disabled: frames() < 2 }),
		ibtn("nextKey", `${t("Next key")} (⇧→)`, () => gotoKey(1), { disabled: !ST.clip }),
		h("span", { className: "zs-count", title: t("Frame · time at 60 fps") }),
		// with the tracks hidden the playhead is still moved here
		bottomOpen() ? null : h("input", { type: "range", className: "zs-mini-scrub", min: "0", max: String(Math.max(0, frames() - 1)), step: "1", value: String(ST.frame), "aria-label": t("Playhead"), oninput: (e) => seek(+e.target.value) }),
		m?.clip ? h("span", { className: `zs-tag${m.clip.loop === false ? "" : " on"}`, title: m.clip.loop === false ? t("Plays once, then holds its last frame") : t("Loops") }, icon("loop", 12), m.clip.loop === false ? t("Once") : t("Loop")) : null,
		h("span", { className: "grow" }),
		h("span", { className: "zs-lbl" }, t("Speed")),
		seg(ST.speed, [[0.1, "0.1×"], [0.25, "0.25×"], [0.5, "0.5×"], [1, "1×"]], (v) => ((ST.speed = +v), savePrefs(), paintTransport())),
		open && ST.clip ? [h("span", { className: "zs-sep" }), ibtn("key", `${t("Add key at playhead")} (K)`, () => addKeyAtPlayhead(), { text: t("Key") , cls: "txt" }), ibtn("bone", t("Bone tracks"), () => ((ST.tlBones = !ST.tlBones), savePrefs(), paintTimeline()), { on: ST.tlBones }), ibtn("minus", t("Narrower frames"), () => zoomTl(1 / 1.4)), ibtn("plus", t("Wider frames"), () => zoomTl(1.4)), ibtn("fit", t("Fit the clip"), () => ((ST.tlZoom = 0), paintTimeline()), { on: !ST.tlZoom })] : null,
		ibtn(open ? "down" : "panelB", `${open ? t("Hide tracks") : t("Show tracks")} (T)`, () => actions.toggleBottom?.()),
	);
	paintPlayhead();
}
function zoomTl(k) {
	const lanes = root.querySelector(".zs-lanes");
	const now = ST.tlZoom || (lanes ? (lanes.clientWidth - 2) / frames() : 6);
	ST.tlZoom = Math.max(1.5, Math.min(40, now * k));
	paintTimeline();
}

// ---------- Tracks ----------
const ppfNow = (lanes) => ST.tlZoom || Math.max(1.5, (lanes.clientWidth - 2) / frames());
function ruler(n, ppf) {
	const every = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((e) => e * ppf >= 44) ?? 600;
	const ticks = [];
	for (let f = 0; f < n; f += every) ticks.push(h("i", { className: "tick", style: `left:${f * ppf}px` }, h("span", {}, every >= 30 ? `${fmt(f / 60, 2)}s` : String(f + 1))));
	return ticks;
}
// While a key is dragged or the ruler is scrubbed the lanes are not rebuilt: the element that holds the pointer
// must stay in the document. Selection marks are updated in place and the rebuild runs when the gesture ends.
let gesture = false, pending = false;
const endGesture = () => {
	if (!gesture) return;
	gesture = false;
	if (pending) (pending = false), paintTimeline();
};
const markKeys = () => root?.querySelectorAll(".zs-lane .key").forEach((el) => el.classList.toggle("on", +el.dataset.i === ST.sel.key));
function paintTimeline() {
	if (!root) return;
	if (gesture) return void ((pending = true), markKeys());
	paintTransport();
	const open = bottomOpen();
	const box = root.querySelector(".zs-tracks");
	root.classList.toggle("open", open);
	const c = curClip(), a = cur();
	if (!open) return put(box);
	if (!c) return put(box, h("div", { className: "zs-empty" }, h("span", {}, t("The rest pose has no timeline")), Object.keys(a?.doc.clips ?? {}).length ? h("button", { type: "button", className: "small", onclick: () => actions.pickClip?.(Object.keys(a.doc.clips)[0]) }, t("Show first animation")) : null));
	const n = frames();
	const rows = [];
	// bones that have a value in any key, in rig order; then IK targets
	const used = new Set(c.keys.flatMap((k) => Object.keys(k.pose ?? {})));
	const bones = a.doc.bones.map((b) => b.name).filter((b) => used.has(b));
	const iks = [...new Set(c.keys.flatMap((k) => Object.keys(k.ik ?? {})))];
	rows.push({ id: "keys", label: t("Keys"), count: c.keys.length, keys: c.keys.map((k, i) => ({ i, t: k.t, ease: k.ease })), main: true });
	if (ST.tlBones) {
		for (const b of bones) rows.push({ id: `b:${b}`, bone: b, label: b, keys: c.keys.map((k, i) => (k.pose?.[b] ? { i, t: k.t } : null)).filter(Boolean) });
		for (const k of iks) rows.push({ id: `ik:${k}`, ik: k, label: `IK · ${k}`, keys: c.keys.map((kk, i) => (kk.ik?.[k] ? { i, t: kk.t } : null)).filter(Boolean) });
	}
	for (const [ek, def] of Object.entries(EFFECTS)) {
		if (!def.span || !c[ek]?.length) continue;
		rows.push({ id: `fx:${ek}`, label: t(def.name), fx: ek, spans: c[ek].map((x, i) => ({ i, span: def.span(x), title: def.title(x) })) });
	}
	if (c.osc?.length) rows.push({ id: "fx:osc", label: t("Oscillations"), fx: "osc", whole: c.osc.length });
	const labels = h("div", { className: "zs-tl-labels" }, h("div", { className: "zs-tl-label head" }, h("span", {}, `${ST.clip}`), h("em", {}, `${fmt(c.duration, 3)}s · ${n}f`)),
		rows.map((r) => h("div", { className: `zs-tl-label${r.main ? " main" : ""}${r.bone && r.bone === ST.sel.poseBone ? " on" : ""}`, title: r.label, onclick: () => (r.bone ? ((ST.sel.poseBone = r.bone), bus.paint("inspector", "timeline")) : r.fx ? actions.openEffect?.(r.fx) : null) }, r.bone ? icon("bone", 11) : r.fx ? icon("spark", 11) : r.ik ? icon("pin", 11) : icon("key", 11), h("span", {}, r.label), r.count !== undefined ? h("em", {}, String(r.count)) : null)));
	const lanes = h("div", { className: "zs-lanes" });
	put(box, labels, lanes);
	const ppf = ppfNow(lanes);
	const W = n * ppf;
	const held = (ST.out?.meta.held ?? []).map((hd, i) => (hd ? h("i", { className: "held", style: `left:${i * ppf}px;width:${ppf}px` }) : null));
	const X = (tp) => Math.min(n - 1, poseToFrame(c, tp)) * ppf + ppf / 2;
	const inner = h("div", { className: "zs-lanes-in", style: `width:${W}px` },
		h("div", { className: "zs-lane ruler" }, held, ruler(n, ppf)),
		rows.map((r) => h("div", { className: `zs-lane${r.main ? " main" : ""}${r.bone && r.bone === ST.sel.poseBone ? " on" : ""}`, "data-row": r.id },
			(r.keys ?? []).map((k) => keyEl(k, r, X, ppf, c)),
			(r.spans ?? []).map((s) => {
				// particle bursts are timed in output time (hit stops do not delay them); the other effects in pose time
				const at = r.fx === "bursts" ? (tp) => tp * 60 : (tp) => poseToFrame(c, tp);
				const x0 = at(s.span[0]) * ppf, x1 = (at(s.span[1]) + (s.span[2] ?? 0) * 60) * ppf;
				return h("i", { className: `span fx-${r.fx}`, title: `${t(EFFECTS[r.fx].one)} · ${s.title}`, style: `left:${x0}px;width:${Math.max(3, x1 - x0)}px`, onpointerdown: (e) => (e.stopPropagation(), actions.openEffect?.(r.fx, s.i)) });
			}),
			r.whole ? h("i", { className: "span fx-osc", style: `left:0;width:${W}px`, title: `${r.whole}` }) : null,
		)),
		h("i", { className: "zs-head" }),
	);
	lanes.append(inner);
	// scrubbing: press anywhere that is not a key
	lanes.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || e.target.closest(".key, .span")) return;
		gesture = true;
		lanes.setPointerCapture(e.pointerId);
		const go = (ev) => {
			if (ev.pointerId !== e.pointerId) return;
			const r = inner.getBoundingClientRect();
			seek(Math.floor((ev.clientX - r.left) / ppf));
			selectKeyAtFrame(ST.frame);
		};
		go(e);
		const up = (ev) => {
			if (ev.pointerId !== e.pointerId) return;
			for (const n of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) lanes.removeEventListener(n, n === "pointermove" ? go : up);
			// the lanes are kept when nothing asked for a rebuild: a second press of a double click lands on the same element
			markKeys();
			endGesture();
			paintTransport();
		};
		lanes.addEventListener("pointermove", go);
		for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) lanes.addEventListener(n, up);
	});
	lanes.addEventListener("dblclick", (e) => {
		if (e.target.closest(".key, .span")) return;
		const r = inner.getBoundingClientRect();
		addKeyAtPlayhead(Math.floor((e.clientX - r.left) / ppf));
	});
	lanes.addEventListener("contextmenu", (e) => {
		if (e.target.closest(".key")) return;
		const r = inner.getBoundingClientRect(), f = Math.floor((e.clientX - r.left) / ppf);
		contextMenu(e, [[t("Add key here"), () => addKeyAtPlayhead(f)], [t("Go to this frame"), () => seek(f)], "-", [t("Fit the clip"), () => ((ST.tlZoom = 0), paintTimeline())]]);
	});
	lanes.addEventListener("wheel", (e) => {
		if (!(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		zoomTl(e.deltaY < 0 ? 1.2 : 1 / 1.2);
	}, { passive: false });
	labels.scrollTop = lanes.scrollTop;
	lanes.addEventListener("scroll", () => (labels.scrollTop = lanes.scrollTop));
	paintPlayhead();
}
function keyEl(k, r, X, ppf, c) {
	const el = h("i", { className: `key${k.i === ST.sel.key ? " on" : ""}${k.ease === "hold" ? " hold" : ""}`, "data-i": String(k.i), style: `left:${X(k.t)}px`, title: `${t("Key")} ${k.i + 1} · ${fmt(k.t, 3)}s${k.ease ? ` · ${k.ease}` : ""}` });
	el.addEventListener("pointerdown", (e) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		gesture = true;
		el.setPointerCapture(e.pointerId);
		selectKey(k.i, { bone: r.bone ?? null });
		// dragging a key on the Keys track changes its time, between its neighbors, in whole frames.
		// The pointer moves in output frames; the key time is pose time (hit stops lie between the two).
		const x0 = e.clientX, f0 = poseToFrame(c, c.keys[k.i].t);
		const lo = (c.keys[k.i - 1]?.t ?? -1 / 60) + 1 / 60, hi = (c.keys[k.i + 1]?.t ?? c.duration + 1 / 60) - 1 / 60;
		let moved = false;
		const move = (ev) => {
			if (ev.pointerId !== e.pointerId || !r.main) return;
			const dx = ev.clientX - x0;
			if (!moved && Math.abs(dx) < 3) return;
			moved = true;
			const tp = frameToPose(curClip(), Math.round(f0 + dx / ppf));
			const nt = +Math.max(lo, Math.min(hi, Math.round(tp * 60) / 60)).toFixed(4);
			if (lo > hi || nt === curClip().keys[k.i].t) return;
			edit((d) => (d.clips[ST.clip].keys[k.i].t = nt), { key: `keydrag.${k.i}`, quiet: true });
			el.style.left = `${X(nt)}px`;
			el.title = `${fmt(nt, 3)}s`;
			bus.paint("keytime");
		};
		const up = (ev) => {
			if (ev.pointerId !== e.pointerId) return;
			for (const n of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(n, n === "pointermove" ? move : up);
			pending = true;
			endGesture();
			if (moved) bus.paint("inspector", "header", "left");
		};
		el.addEventListener("pointermove", move);
		for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(n, up);
	});
	el.addEventListener("contextmenu", (e) => (selectKey(k.i, { jump: false }), contextMenu(e, [[t("Duplicate key"), () => duplicateKey(k.i), { disabled: !canDuplicateKey(c, k.i) }], [t("Delete key"), () => deleteKey(k.i), { disabled: c.keys.length < 2, danger: true }], "-", ...["inout", ...EASES].map((ez) => [`${t("Easing")}: ${ez}`, () => edit((d) => (d.clips[ST.clip].keys[k.i].ease = ez === "inout" && !c.keys[k.i].ease ? "" : ez), { structural: true }), { checked: (c.keys[k.i].ease || "inout") === ez }])])));
	return el;
}
function paintPlayhead() {
	if (!root) return;
	const n = frames();
	const cnt = root.querySelector(".zs-count");
	const mini = root.querySelector(".zs-mini-scrub");
	if (mini && document.activeElement !== mini) (mini.max = String(Math.max(0, n - 1))), (mini.value = String(ST.frame));
	if (cnt) cnt.textContent = `${String(ST.frame + 1).padStart(String(n).length, "0")} / ${n} · ${(ST.frame / 60).toFixed(3)} s`;
	const lanes = root.querySelector(".zs-lanes"), hd = root.querySelector(".zs-head");
	if (!lanes || !hd) return;
	const ppf = ppfNow(lanes);
	const x = (ST.frame + 0.5) * ppf;
	hd.style.left = `${x}px`;
	// keep the playhead in view while playing a zoomed timeline
	if (ST.tlZoom && ST.playing && (x < lanes.scrollLeft || x > lanes.scrollLeft + lanes.clientWidth - 20)) lanes.scrollLeft = Math.max(0, x - 40);
}

export function timeline() {
	if (root) return root;
	root = h("section", { className: "zs-tl" }, h("div", { className: "zs-transport", role: "toolbar", "aria-label": t("Playback") }), h("div", { className: "zs-tracks" }));
	bus.register("timeline", paintTimeline);
	bus.register("transport", paintTransport);
	bus.register("playhead", paintPlayhead);
	// only a change of width moves the frame columns (painting the tracks must not start another round)
	let lastW = 0;
	new ResizeObserver(() => {
		const w = Math.round(root.clientWidth);
		if (w === lastW) return;
		lastW = w;
		if (root.isConnected && bottomOpen() && !ST.tlZoom) paintTimeline();
	}).observe(root);
	paintTimeline();
	return root;
}
export { paintTimeline };
