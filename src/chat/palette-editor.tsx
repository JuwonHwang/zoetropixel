import { cn } from "cn";
import { ArrowLeftIcon, CopyIcon, SparklesIcon, DownloadIcon, FileUpIcon, Loader2Icon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FC, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useHost } from "./ctx";
import type { Palette } from "./host";
import { t } from "./i18n";
// palette-sample.js has no type declarations (allowJs is off), so it is typed below
// @ts-ignore
import * as paletteSampleJs from "../app/palette-sample.js";

// Palettes are picked, created and edited inside the chat panel (no popup window). Built-in palettes are copied before editing
type Draft = { id?: string; name: string; colors: string[] };

// Color strip: fits all colors into one row of fixed width regardless of count
type SampleImg = { url: string; w: number; h: number };
const { paletteSample, drawnSample, randomSample } = paletteSampleJs as { paletteSample: (colors: string[] | null) => Promise<SampleImg>; drawnSample: (colors: string[] | null) => SampleImg | null; randomSample: () => Promise<SampleImg> };
// The same small figure drawn with a palette, shown at a whole-number scale so its pixels stay square
// cycle (with no palette): redraws the figure in random colors every 1.2 s, unless the system asks for reduced motion
// fill: the figure takes the whole box it is in, at the largest whole-number scale that fits
export const Sample: FC<{ colors: string[] | null; scale?: number; cycle?: boolean; fill?: boolean; className?: string }> = ({ colors, scale = 2, cycle, fill, className }) => {
	// the engine draws the figure; until it arrives the figure drawn before (or nothing) is shown
	const key = colors?.join() ?? "";
	const [fixed, setFixed] = useState<SampleImg | null>(() => drawnSample(colors));
	useEffect(() => {
		let on = true;
		const now = drawnSample(colors);
		if (now) setFixed(now);
		else paletteSample(colors).then((x) => on && setFixed(x), () => {});
		return () => {
			on = false;
		};
	}, [key]); // eslint-disable-line react-hooks/exhaustive-deps
	const [rand, setRand] = useState<SampleImg | null>(null);
	const spin = !!cycle && !colors?.length;
	useEffect(() => {
		setRand(null);
		if (!spin || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		let on = true;
		const next = () => randomSample().then((x) => on && setRand(x), () => {});
		next();
		const id = setInterval(next, 1200);
		return () => {
			on = false;
			clearInterval(id);
		};
	}, [spin]);
	const s = (spin && rand) || fixed;
	const box = useRef<HTMLDivElement>(null);
	const [fit, setFit] = useState(scale);
	const [boxW, setBoxW] = useState(0);
	useEffect(() => {
		const el = box.current;
		if (!fill || !el || !s) return;
		// The box takes its parent's height; its width follows the figure's aspect ratio
		const measure = () => {
			const h = el.clientHeight;
			setBoxW(Math.round((h * s.w) / s.h));
			setFit(Math.max(1, Math.floor(h / s.h)));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [fill, s?.w, s?.h]); // eslint-disable-line react-hooks/exhaustive-deps
	if (!s) return fill ? <div ref={box} className="relative h-full" /> : null;
	const img = <img src={s.url} alt="" draggable={false} width={s.w * (fill ? fit : scale)} height={s.h * (fill ? fit : scale)} className={cn("shrink-0 [image-rendering:pixelated]", fill && "absolute inset-0 m-auto", className)} />;
	// The image is out of the layout, so the box height comes from its parent only
	return fill ? (
		<div ref={box} className="relative h-full" style={{ width: boxW }}>
			{img}
		</div>
	) : (
		img
	);
};
export const Swatches: FC<{ colors: string[]; className?: string; size?: string }> = ({ colors, className, size = "h-2.5" }) => (
	<span className={cn("flex overflow-hidden rounded-[3px]", size, className)}>
		{colors.length ? colors.map((c, i) => <i key={`${c}-${i}`} className="h-full min-w-0 flex-1" style={{ background: c }} />) : <span className="text-muted-foreground text-[12px] leading-none">{t("No colors")}</span>}
	</span>
);

const Btn: FC<{ onClick: () => void; children: ReactNode; disabled?: boolean; primary?: boolean; danger?: boolean; title?: string; className?: string }> = ({ onClick, children, disabled, primary, danger, title, className }) => (
	<button
		type="button"
		title={title}
		disabled={disabled}
		onClick={onClick}
		className={cn(
			"flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors disabled:cursor-default disabled:opacity-40",
			primary ? "bg-primary border-primary font-semibold text-white enabled:hover:bg-[#4590f5]" : danger ? "border-input text-[#ff9a87] enabled:hover:bg-[#ff7d66]/10" : "border-input bg-well enabled:hover:bg-white/6",
			className,
		)}
	>
		{children}
	</button>
);

// ---------- Color picker: in-panel instead of the OS color dialog ----------
const hexToHsv = (hex: string): [number, number, number] => {
	const n = parseInt(hex.slice(1), 16);
	const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
	const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
	const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return [h * 60, max === 0 ? 0 : d / max, max];
};
const hsvToHex = (h: number, s: number, v: number) => {
	const f = (k: number) => {
		const x = (k + h / 60) % 6;
		return Math.round(255 * (v - v * s * Math.max(0, Math.min(x, 4 - x, 1))));
	};
	return `#${[f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
};
const dragOn = (el: HTMLElement, e: React.PointerEvent, f: (x: number, y: number) => void) => {
	const r = el.getBoundingClientRect();
	const at = (ev: { clientX: number; clientY: number }) => f(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
	el.setPointerCapture(e.pointerId);
	at(e);
	const move = (ev: PointerEvent) => at(ev);
	const up = () => (el.removeEventListener("pointermove", move), el.removeEventListener("pointerup", up));
	el.addEventListener("pointermove", move);
	el.addEventListener("pointerup", up);
};
const ColorPad: FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
	// Keep hsv separately so hue doesn't jump when saturation is 0
	const [hsv, setHsv] = useState(() => hexToHsv(value));
	useEffect(() => {
		if (hsvToHex(...hsv) !== value) setHsv(hexToHsv(value));
	}, [value]); // eslint-disable-line react-hooks/exhaustive-deps
	const put = (h: number, s: number, v: number) => (setHsv([h, s, v]), onChange(hsvToHex(h, s, v)));
	const [h, s, v] = hsv;
	return (
		<div className="flex flex-col gap-2">
			<div
				className="relative h-28 cursor-crosshair touch-none rounded-md"
				style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h} 100% 50%))` }}
				onPointerDown={(e) => dragOn(e.currentTarget, e, (x, y) => put(h, x, 1 - y))}
			>
				<i className="pointer-events-none absolute size-3 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%` }} />
			</div>
			<div
				className="relative h-3 cursor-pointer touch-none rounded-full"
				style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
				onPointerDown={(e) => dragOn(e.currentTarget, e, (x) => put(x * 359.9, s, v))}
			>
				<i className="pointer-events-none absolute top-1/2 size-3.5 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" style={{ left: `${(h / 360) * 100}%`, background: `hsl(${h} 100% 50%)` }} />
			</div>
		</div>
	);
};

const HexInput: FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
	const [text, setText] = useState(value);
	useEffect(() => setText(value), [value]);
	const commit = () => {
		const m = /^#?([0-9a-f]{6})$/i.exec(text.trim());
		if (m) onChange(`#${m[1]!.toLowerCase()}`);
		else setText(value);
	};
	return <input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} spellCheck={false} aria-label="hex" className="border-input bg-well focus:border-primary/70 h-8 w-24 rounded-md border px-2 font-mono text-[13px] outline-none" />;
};

// ---------- Edit: expands in place of the list ----------
const Editor: FC<{ start: Draft; fresh: boolean; onDone: (p: Draft | null) => void }> = ({ start, fresh, onDone }) => {
	const { host } = useHost();
	const key = (p: Draft) => JSON.stringify({ name: p.name, colors: p.colors });
	const [draft, setDraft] = useState<Draft>(start);
	const [sel, setSel] = useState(0);
	const [ask, setAsk] = useState(false);
	const [paste, setPaste] = useState("");
	const drag = useRef<number | null>(null);
	const dirty = fresh || key(draft) !== key(start);
	const color = draft.colors[sel];
	const edit = (colors: string[], keepSel = sel) => (setDraft({ ...draft, colors }), setSel(Math.max(0, Math.min(keepSel, colors.length - 1))));
	const hexPaste = useMemo(() => host.parseHex(paste), [host, paste]);
	const save = () => onDone(host.savePalette({ id: draft.id, name: draft.name, colors: draft.colors }));

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center gap-2">
				<button type="button" aria-label={t("Back to list")} title={t("Back to list")} onClick={() => (dirty ? setAsk(true) : onDone(null))} className="text-muted-foreground hover:text-foreground grid size-8 shrink-0 place-items-center rounded-md hover:bg-white/8">
					<ArrowLeftIcon className="size-4" />
				</button>
				<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label={t("Palette name")} className="border-input bg-well focus:border-primary/70 h-8 min-w-0 flex-1 rounded-md border px-2.5 text-[14px] font-semibold outline-none" />
				<span className="text-muted-foreground font-mono text-[12.5px]">{t("{n} colors", { n: draft.colors.length })}</span>
			</div>
			<div className="bg-well flex justify-center rounded-md p-2">
				<Sample colors={draft.colors} scale={3} />
			</div>

			<div role="listbox" aria-label={t("colors")} className="flex flex-wrap gap-1.5">
				{draft.colors.map((c, i) => (
					<button
						key={`${c}-${i}`}
						type="button"
						role="option"
						aria-selected={i === sel}
						title={`${c} · ${t("Drag to reorder")}`}
						draggable
						onDragStart={() => (drag.current = i)}
						onDragOver={(e) => e.preventDefault()}
						onDrop={() => {
							const from = drag.current;
							drag.current = null;
							if (from === null || from === i) return;
							const a = [...draft.colors];
							const [m] = a.splice(from, 1);
							a.splice(i, 0, m!);
							edit(a, i);
						}}
						onClick={() => setSel(i)}
						className={cn("size-8 rounded-md border-2 transition-[border-color]", i === sel ? "border-white" : "border-transparent hover:border-[#5b5f6b]")}
						style={{ background: c, boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.35)" }}
					/>
				))}
				<button type="button" aria-label={t("Add color")} title={t("Add color")} onClick={() => edit([...draft.colors, color ?? "#808080"], draft.colors.length)} className="border-input text-muted-foreground hover:text-foreground grid size-8 place-items-center rounded-md border border-dashed hover:bg-white/5">
					<PlusIcon className="size-4" />
				</button>
			</div>

			{color ? (
				<div className="bg-well flex flex-col gap-2 rounded-md p-2.5">
					<ColorPad value={color} onChange={(v) => edit(draft.colors.map((x, i) => (i === sel ? v : x)))} />
					<div className="flex items-center gap-2">
						<i className="size-8 shrink-0 rounded-md" style={{ background: color, boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.15)" }} />
						<HexInput value={color} onChange={(v) => edit(draft.colors.map((x, i) => (i === sel ? v : x)))} />
						<span className="text-muted-foreground text-[12.5px]">{t("Color {n}", { n: sel + 1 })}</span>
						<span className="grow" />
						<Btn danger onClick={() => edit(draft.colors.filter((_, i) => i !== sel))} disabled={draft.colors.length <= 1} title={t("Remove this color")}>
							<Trash2Icon className="size-3.5" />
							{t("Remove")}
						</Btn>
					</div>
				</div>
			) : null}

			<div className="flex items-center gap-2">
				<input value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={t("Paste hex: #1a1c2c 5d275d …")} spellCheck={false} className="border-input bg-well focus:border-primary/70 placeholder:text-muted-foreground h-8 min-w-0 flex-1 rounded-md border px-2.5 font-mono text-[12.5px] outline-none" />
				<Btn onClick={() => (edit([...draft.colors, ...hexPaste.filter((c) => !draft.colors.includes(c))]), setPaste(""))} disabled={!hexPaste.length} title={t("Adds the found colors to the end.")}>
					{hexPaste.length ? t("Add {n} colors", { n: hexPaste.length }) : t("Add")}
				</Btn>
				<Btn onClick={() => (edit(hexPaste, 0), setPaste(""))} disabled={!hexPaste.length} title={t("Replaces all colors with the found colors.")}>
					{t("Replace")}
				</Btn>
			</div>

			<div className="border-border flex items-center gap-2 border-t pt-3">
				{ask ? (
					<>
						<span className="text-[13px]">{t("Discard unsaved changes?")}</span>
						<span className="grow" />
						<Btn onClick={() => setAsk(false)}>{t("Keep editing")}</Btn>
						<Btn danger onClick={() => onDone(null)}>
							{t("Discard")}
						</Btn>
					</>
				) : (
					<>
						{draft.id ? (
							<Btn danger onClick={() => (host.deletePalette(draft.id!), onDone(null))} title={t("Deletes the palette from the library.")}>
								<Trash2Icon className="size-3.5" />
								{t("Delete")}
							</Btn>
						) : null}
						<Btn onClick={() => host.exportPalette(draft)} title={t("Export as .gpl · .hex")}>
							<DownloadIcon className="size-3.5" />
							{t("Export")}
						</Btn>
						<span className="grow" />
						<Btn primary onClick={save} disabled={!draft.colors.length || !draft.name.trim()}>
							{t("Save and use")}
						</Btn>
					</>
				)}
			</div>
		</div>
	);
};

// ---------- Palette field: pick from the library list; create and edit happen here too ----------
// No palette fits: describe it, and the agent makes one and selects it
const Describe: FC<{ disabled?: boolean }> = ({ disabled }) => {
	const { host, snap } = useHost();
	const [text, setText] = useState("");
	const making = !!snap.job && snap.doc.jobStage == null;
	const go = () => text.trim() && (host.makePalette(text), setText(""));
	return (
		<div className="flex flex-col gap-1">
			<div className="flex items-center gap-1.5">
				<input
					value={text}
					disabled={disabled || !!snap.job}
					onChange={(e) => setText(e.target.value)}
					onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), go())}
					placeholder={t("None fits? Describe it (e.g. dark forest, 12 colors)")}
					aria-label={t("Palette in words")}
					className="border-input bg-well placeholder:text-muted-foreground/70 h-8 min-w-0 flex-1 rounded-md border px-2.5 text-[13px] outline-none focus:border-primary/70"
				/>
				<button type="button" onClick={go} disabled={disabled || !!snap.job || !text.trim()} className="border-input bg-well flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium enabled:hover:bg-white/6 disabled:opacity-40">
					{making ? <Loader2Icon className="size-3.5 animate-spin" /> : <SparklesIcon className="size-3.5" />}
					{making ? t("Making") : t("Make")}
				</button>
			</div>
		</div>
	);
};

export const PaletteField: FC<{ disabled?: boolean; footer?: ReactNode }> = ({ disabled, footer }) => {
	const { host, snap } = useHost();
	const cur = snap.doc.palette;
	const lib = snap.library;
	const [editing, setEditing] = useState<{ draft: Draft; fresh: boolean } | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [count, setCount] = useState(16);
	const [over, setOver] = useState<null | "ok" | "bad">(null);
	const box = useRef<HTMLDivElement>(null);
	const live = useRef({ count, busy, editing });
	live.current = { count, busy, editing };

	const open = (draft: Draft, fresh: boolean) => setEditing({ draft: { ...draft, colors: [...draft.colors] }, fresh });
	const run = async (label: string, f: () => Promise<{ name: string; colors: string[] } | null>) => {
		setBusy(label);
		try {
			const p = await f();
			if (p) open({ name: p.name, colors: p.colors }, true);
		} finally {
			setBusy(null);
		}
	};
	// Drop: import palette files, extract colors from images. The app window receives file drops, so check the drop position is over this field
	useEffect(() => {
		if (disabled) return;
		const kind = (path: string) => (/\.(gpl|hex|txt)$/i.test(path) ? "pal" : /\.(png|jpe?g|webp|gif|bmp)$/i.test(path) ? "img" : null);
		const inside = (x: number, y: number) => {
			const r = box.current?.getBoundingClientRect();
			const px = x / devicePixelRatio, py = y / devicePixelRatio;
			return !!r && px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
		};
		let stop: (() => void) | undefined;
		let gone = false;
		let paths: string[] = [];
		getCurrentWebview()
			.onDragDropEvent((e) => {
				const p = e.payload;
				if (p.type === "leave") return setOver(null);
				if (p.type === "enter") paths = p.paths;
				const here = inside(p.position.x, p.position.y) && !live.current.editing;
				const k = paths.length === 1 ? kind(paths[0]!) : null;
				if (p.type !== "drop") return setOver(here ? (k ? "ok" : "bad") : null);
				setOver(null);
				if (!here || !k || live.current.busy) return;
				const path = paths[0]!;
				void run(k === "pal" ? t("Importing") : t("Extracting colors from the image"), () => host.paletteFromFile(Math.max(2, live.current.count), path));
			})
			.then((u) => (gone ? u() : (stop = u)));
		return () => {
			gone = true;
			stop?.();
		};
	}, [disabled]); // eslint-disable-line react-hooks/exhaustive-deps

	if (disabled) {
		return (
			<div className="border-input flex min-h-10 items-center gap-2.5 rounded-md border px-2 py-1.5">
				{cur ? <Swatches colors={cur.colors} className="w-24 shrink-0" /> : <span className="text-muted-foreground w-24 shrink-0 text-[12px]">{t("Free (agent decides)")}</span>}
				<b className="min-w-0 flex-1 truncate text-[13px] font-semibold">{cur ? t("{name} · {n} colors", { name: cur.name, n: cur.colors.length }) : t("The agent decides")}</b>
			</div>
		);
	}

	if (editing) {
		return (
			<Editor
				start={editing.draft}
				fresh={editing.fresh}
				onDone={(p) => {
					if (p) host.usePalette(p);
					setEditing(null);
				}}
			/>
		);
	}

	// Palette local to this file, not in the library (made via chat, or from another computer)
	const own = cur && !lib.some((p) => p.id === cur.id) ? cur : null;
	const Row: FC<{ p: Palette | Draft | null; on: boolean; note?: string }> = ({ p, on, note }) => {
		const builtin = !!(p as Palette | null)?.builtin;
		return (
			<li className={cn("group flex items-center rounded-md transition-colors", on ? "bg-primary/15" : "hover:bg-white/5")}>
				<button type="button" role="option" aria-selected={on} onClick={() => host.usePalette(p)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-left">
					{p ? <Swatches colors={p.colors} className="w-28 shrink-0" size="h-3" /> : <span className="text-muted-foreground w-28 shrink-0 text-[12px]">{t("Free (agent decides)")}</span>}
					<span className="min-w-0 flex-1 truncate text-[13.5px]">{p ? p.name : t("The agent decides")}</span>
					{note ? <span className="text-work shrink-0 text-[11.5px]">{note}</span> : null}
					{p ? <span className="text-muted-foreground shrink-0 font-mono text-[11.5px]">{p.colors.length}</span> : null}
				</button>
				{p ? (
					<button
						type="button"
						aria-label={builtin ? t("Copy and edit {name}", { name: p.name }) : t("Edit {name}", { name: p.name })}
						title={builtin ? t("This is a built-in palette, so it is copied before editing.") : t("Edit")}
						onClick={() => (host.usePalette(p), open(builtin ? { name: t("{name} copy", { name: p.name }), colors: p.colors } : p, builtin || !("id" in p && p.id && lib.some((x) => x.id === p.id))))}
						className={cn("text-muted-foreground hover:text-foreground me-1 grid size-7 shrink-0 place-items-center rounded-md hover:bg-white/10", on ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100")}
					>
						{builtin ? <CopyIcon className="size-3.5" /> : <PencilIcon className="size-3.5" />}
					</button>
				) : (
					<span className="me-1 size-7 shrink-0" />
				)}
			</li>
		);
	};
	const mine = lib.filter((p) => !p.builtin);
	const builtin = lib.filter((p) => p.builtin);
	const Head: FC<{ children: ReactNode }> = ({ children }) => <li className="text-muted-foreground px-2 pt-2 pb-0.5 text-[11.5px] font-semibold first:pt-0.5">{children}</li>;

	return (
		<div ref={box} className={cn("relative flex flex-col gap-2 rounded-md", over && "outline-2 outline-offset-4", over === "ok" ? "outline-primary" : over === "bad" && "outline-[#ff7d66]")}>
			{over ? (
				<div className={cn("pointer-events-none absolute -inset-1 z-10 grid place-items-center rounded-md text-[13.5px] font-semibold backdrop-blur-[1px]", over === "ok" ? "bg-[#15233b]/90 text-white" : "bg-[#3a1d1a]/90 text-[#ffb3a6]")}>
					{over === "ok" ? t("Drop to make a palette.") : t("You can drop only one palette file (.gpl · .hex) or one image.")}
				</div>
			) : null}
			<div className="flex items-stretch gap-3">
				{/* One sample figure: picking a palette redraws it in that palette's colors */}
				<figure title={cur ? t("Sample drawn with {name}", { name: cur.name }) : t("The agent picks the colors, so the sample shows random colors")} className="bg-well flex shrink-0 rounded-md p-1.5">
					<Sample colors={cur?.colors ?? null} cycle fill />
				</figure>
				<ul role="listbox" aria-label={t("Palette")} className="flex min-w-0 flex-1 flex-col">
					<Row p={null} on={!cur} />
					{own ? <Row p={own} on note={t("Only in this file")} /> : null}
					{mine.length ? <Head>{t("My palettes")}</Head> : null}
					{mine.map((p) => (
						<Row key={p.id} p={p} on={cur?.id === p.id} />
					))}
					<Head>{t("Built-in")}</Head>
					{builtin.map((p) => (
						<Row key={p.id} p={p} on={cur?.id === p.id} />
					))}
				</ul>
			</div>
			<div className="flex flex-wrap items-center gap-1.5">
				<Btn onClick={() => open({ name: t("New palette"), colors: ["#1a1a1f", "#f2f2f2"] }, true)}>
					<PlusIcon className="size-3.5" />
					{t("New palette")}
				</Btn>
				<span className="border-input bg-well flex h-8 items-center overflow-hidden rounded-md border">
					<button type="button" onClick={() => run(t("Importing"), () => host.paletteFromFile(Math.max(2, count)))} disabled={!!busy} title={t("Palette files (.gpl · .hex) are imported as they are. Images are reduced to the set number of colors.")} className="flex h-full items-center gap-1.5 px-2.5 text-[13px] font-medium enabled:hover:bg-white/6 disabled:opacity-40">
						<FileUpIcon className="size-3.5" />
						{t("From file")}
					</button>
					<label className="border-input text-muted-foreground flex h-full items-center gap-1 border-s ps-2 pe-2 text-[12px]" title={t("Number of colors to extract from an image (2–64)")}>
						{t("Images:")}
						<input
							inputMode="numeric"
							value={count}
							onChange={(e) => setCount(Math.min(64, Number(e.target.value.replace(/\D/g, "")) || 0))}
							onBlur={() => setCount((c) => Math.max(2, c))}
							className="text-foreground w-6 bg-transparent text-end font-mono text-[13px] tabular-nums outline-none"
							aria-label={t("Number of colors to extract from an image (2–64)")}
						/>
						{t("colors")}
					</label>
				</span>
				{busy ? (
					<span className="text-work flex items-center gap-1.5 text-[12.5px]">
						<Loader2Icon className="size-3.5 animate-spin" />
						{busy}
					</span>
				) : null}
			</div>
			<Describe disabled={disabled} />
			{footer}
		</div>
	);
};

