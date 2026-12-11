import { cn } from "cn";
import { EyeIcon, PaletteIcon, RulerIcon, PlusIcon, CpuIcon, BoxIcon, CheckIcon, ChevronDownIcon, FilmIcon, Grid3x3Icon, ImagesIcon, RotateCcwIcon, RotateCwIcon, SlidersHorizontalIcon, TriangleAlertIcon, UploadIcon, XIcon, Loader2Icon, type LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type FC, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useHost } from "./ctx";
import type { Dir, PanelKind, PipeStep, RedoKind, Stage } from "./host";
import { t } from "./i18n";
import { PaletteField } from "./palette-editor";
import { DIR_VARIANTS, DirField, SIZE_VARIANTS, SizeField, VariantPick, ViewField, useVariant } from "./setup-fields";

// Tool panels the agent opens in the chat. Changes are reflected in the center canvas immediately.
const PANEL: Record<PanelKind, { name: string; icon: LucideIcon }> = {
	setup: { name: "Creation settings", icon: SlidersHorizontalIcon },
	palette: { name: "Palette", icon: PaletteIcon },
	view: { name: "View angle", icon: EyeIcon },
	size: { name: "Size", icon: RulerIcon },
	cands: { name: "Candidate images", icon: ImagesIcon },
	voxel: { name: "Voxel model", icon: BoxIcon },
	sprite: { name: "Sprite settings", icon: Grid3x3Icon },
	anim: { name: "Animation", icon: FilmIcon },
	export: { name: "Export", icon: UploadIcon },
};

export const PanelPart: FC<{ kind: PanelKind; latest: boolean }> = ({ kind, latest }) => {
	const { snap } = useHost();
	const d = snap.doc;
	// Only the last panel of each kind is expanded. Setup after creation started and finished exports show only a summary
	// Palette and view are expanded only during their stage
	const active = latest && !(kind === "setup" && d.created) && !(kind === "export" && d.ex?.done) && !(kind === "palette" && d.setupStep !== "palette") && !(kind === "view" && d.setupStep !== "view") && !(kind === "size" && d.setupStep !== "size");
	const [open, setOpen] = useState(active);
	useEffect(() => setOpen(active), [active]);
	const meta = PANEL[kind];
	const Body = BODY[kind];
	const summary = kind === "palette" && !active ? (d.palette ? t("{name} · {n} colors", { name: d.palette.name, n: d.palette.colors.length }) : t("Free (agent decides)")) : kind === "view" && !active ? presetSummary(d) : kind === "size" && !active ? t("Height {n}px", { n: d.height }) : kind === "setup" && d.created ? `${d.palette ? t("{name} · {n} colors", { name: d.palette.name, n: d.palette.colors.length }) : t("Free (agent decides)")} · ${presetSummary(d)}` : kind === "sprite" && !latest ? `${d.height}px · ${t("{n} directions", { n: d.angles.length })} · ${d.anims.length ? d.anims.map((a) => d.animNames[a]).join(" · ") : t("Still image")}` : kind === "export" && latest && d.ex?.done ? t("Exported") : null;
	return (
		<section className={cn("bg-card min-w-0 overflow-hidden rounded-lg border", active ? "border-[#3b3e47]" : "border-border")}>
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-10 w-full items-center gap-2 px-3 text-left text-[14px] font-semibold hover:bg-white/5">
				<meta.icon className="text-muted-foreground size-4" />
				<span className="shrink-0">{t(meta.name)}</span>
				<span className="text-muted-foreground min-w-0 flex-1 truncate font-normal">{summary}</span>
				<ChevronDownIcon className={cn("text-muted-foreground size-3.5 transition-transform", !open && "-rotate-90")} />
			</button>
			{open ? (
				<div className="border-border flex flex-col gap-4 border-t p-3.5">
					<Body />
					{active && ENGINE_PANELS.has(kind) ? <EngineRow /> : null}
				</div>
			) : null}
		</section>
	);
};

// ---------- Small parts ----------
// In the inspector, properties are laid out compactly as "name | value" rows (like Unity's inspector)
const Dense = createContext(false);
const Field: FC<{ label: string; children: ReactNode; className?: string; extra?: ReactNode }> = ({ label, children, className, extra }) =>
	useContext(Dense) ? (
		<div className={cn("grid min-w-0 grid-cols-[76px_minmax(0,1fr)] items-start gap-x-2", className)}>
			<span className="text-muted-foreground flex min-h-6 items-center text-[12px]">
				{label}
				{extra}
			</span>
			<div className="min-w-0">{children}</div>
		</div>
	) : (
		<div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
			<span className="text-muted-foreground flex items-center text-[12.5px] font-semibold">
				{label}
				{extra}
			</span>
			{children}
		</div>
	);

function Seg<T extends string | number>({ items, value, onPick, disabled, label }: { items: [T, string][]; value: T; onPick: (v: T) => void; disabled?: boolean; label: string }) {
	return (
		<div role="radiogroup" aria-label={label} className="flex w-fit rounded-md bg-black/40 p-0.5">
			{items.map(([k, n]) => (
				<button
					key={String(k)}
					type="button"
					role="radio"
					aria-checked={value === k}
					disabled={disabled}
					onClick={() => onPick(k)}
					className={cn("h-6 rounded border px-2 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-default", value === k ? "text-foreground border-input bg-[#34363e] shadow-sm" : "text-muted-foreground enabled:hover:text-foreground border-transparent")}
				>
					{n}
				</button>
			))}
		</div>
	);
}

const Chip: FC<{ on: boolean; onClick: () => void; disabled?: boolean; title?: string; children: ReactNode }> = ({ on, onClick, disabled, title, children }) => (
	<button
		type="button"
		title={title}
		aria-pressed={on}
		disabled={disabled}
		onClick={onClick}
		className={cn("flex h-6 items-center gap-1 rounded-full border px-2.5 text-[13px] font-medium transition-colors disabled:cursor-default", on ? "border-primary/60 bg-primary/15 text-accent-foreground" : "border-input text-muted-foreground enabled:hover:text-foreground")}
	>
		{/* Always reserve the check slot so the chip doesn't resize when toggled */}
		<CheckIcon className={cn("size-3 shrink-0", !on && "invisible")} />
		{children}
	</button>
);

const Primary: FC<{ onClick: () => void; disabled?: boolean; children: ReactNode }> = ({ onClick, disabled, children }) => (
	<button type="button" onClick={onClick} disabled={disabled} className="bg-primary text-primary-foreground flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-semibold shadow-sm transition-colors hover:bg-[#4590f5] disabled:opacity-35">
		{children}
	</button>
);

const IconBtn: FC<{ label: string; onClick: () => void; children: ReactNode; on?: boolean; className?: string }> = ({ label, onClick, children, on, className }) => (
	<button type="button" aria-label={label} title={label} onClick={onClick} className={cn("text-muted-foreground hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/8", on && "bg-primary hover:bg-primary text-white hover:text-white", className)}>
		{children}
	</button>
);

// Directions are always picked on the same 3×3 grid (the center cell varies by use)
const COMPASS: (Dir | null)[] = ["nw", "n", "ne", "w", null, "e", "sw", "s", "se"];
const Dial: FC<{ value: Dir | null; onPick: (d: Dir) => void; names: Record<Dir, string>; center?: ReactNode }> = ({ value, onPick, names, center }) => (
	<div role="radiogroup" aria-label={t("Direction")} className="grid w-fit grid-cols-3 gap-0.5 rounded-md bg-black/40 p-1">
		{COMPASS.map((d, i) =>
			d ? (
				<button key={d} type="button" role="radio" aria-checked={value === d} title={names[d]} aria-label={names[d]} onClick={() => onPick(d)} className={cn("size-4 rounded-[3px] transition-colors", value === d ? "bg-primary" : "bg-[#34363e] hover:bg-[#4a4d57]")} />
			) : (
				<span key={i} className="grid size-4 place-items-center">
					{center}
				</span>
			),
		)}
	</div>
);

// ---------- Creation settings ----------
const Setup: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const locked = d.created;
	return (
		<>
			<Field label={t("Palette")}>
				<PaletteField disabled={locked} />
			</Field>
			<Field label={t("View angle")}>
				<ViewPresetField disabled={locked} />
			</Field>
			{locked ? null : <Primary onClick={() => host.create()}>{t("Create")}</Primary>}
		</>
	);
};

// ---------- Per-file engine override: collapsed under panels with a pending agent task ----------
const ENGINE_PANELS = new Set<PanelKind>(["size", "cands", "voxel", "sprite", "anim"]);
const EngineRow: FC = () => {
	const { host, snap } = useHost();
	const e = snap.doc.engine;
	const busy = !!snap.job;
	const [open, setOpen] = useState(false);
	const row = (label: string, kind: "agent" | "engine", names: Record<string, string>, cur: string | null, def: string, off: Record<string, string> = {}) => (
		<div className="flex flex-wrap items-center gap-1">
			<span className="text-muted-foreground w-14 shrink-0 text-[12.5px]">{label}</span>
			<Chip on={cur === null} disabled={busy} onClick={() => host.setEngine(kind, null)}>
				{t("Default ({name})", { name: names[def]! })}
			</Chip>
			{Object.entries(names).map(([k, n]) => (
				<Chip key={k} on={cur === k} disabled={busy || !!off[k]} onClick={() => host.setEngine(kind, k)}>
					{n}
					{off[k] ? ` · ${off[k]}` : ""}
				</Chip>
			))}
		</div>
	);
	return (
		<div className="border-border -mx-3.5 -mb-3.5 border-t px-3.5 py-2">
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1.5 text-left text-[12.5px]">
				<CpuIcon className="size-3.5" />
				<span className="min-w-0 flex-1 truncate">
					{t("Agent {agent} · Image engine {image}", { agent: e.agents[e.agent]!, image: e.images[e.image]! })}
					{e.agentOverride || e.imageOverride ? ` (${t("this file only")})` : ""}
				</span>
				<ChevronDownIcon className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
			</button>
			{open ? (
				<div className="mt-2 flex flex-col gap-1.5">
					{row(t("Agent"), "agent", e.agents, e.agentOverride, e.agentDefault)}
					{row(t("Image"), "engine", e.images, e.imageOverride, e.imageDefault, { local: t("Not available yet") })}
					<span className="text-muted-foreground text-[12px]">{t("Change the app-wide defaults in the status bar below.")}</span>
				</div>
			) : null}
		</div>
	);
};

// ---------- Pre-creation stages: palette → view ----------
const PaletteStep: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const on = d.setupStep === "palette" && !d.created;
	return (
		<>
			<PaletteField disabled={!on} footer={<Primary onClick={() => host.confirmPalette()}>{d.palette ? t("Use this palette") : t("Leave it to the agent")}</Primary>} />
		</>
	);
};
const ViewStep: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const on = d.setupStep === "view" && !d.created;
	return (
		<>
			<ViewPresetField disabled={!on} />
			{on ? <Primary onClick={() => host.create()}>{t("Use this view angle")}</Primary> : null}
		</>
	);
};

const SizeStep: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const on = d.setupStep === "size" && !d.created;
	const [sizeV, setSizeV] = useVariant("size", "A");
	return (
		<>
			<Field label={t("Height")} extra={on ? <VariantPick value={sizeV} onPick={setSizeV} items={SIZE_VARIANTS} /> : undefined}>
				<SizeField value={d.height} disabled={!on} onChange={(v) => host.set("height", v)} variant={sizeV} />
			</Field>
			{on ? <Primary onClick={() => host.confirmSize()}>{t("Make candidates at this height")}</Primary> : null}
		</>
	);
};

// ---------- Sprite settings: opened after the voxels are confirmed ----------
// Frame count: a global value plus per-animation overrides. Empty falls back to the global value (or the model's value)
const NumBox: FC<{ value: number | null; placeholder: string; label: string; disabled: boolean; step?: number; onSet: (n: number | null) => void }> = ({ value, placeholder, label, disabled, step = 1, onSet }) => {
	const [text, setText] = useState(value == null ? "" : String(value));
	useEffect(() => setText(value == null ? "" : String(value)), [value]);
	const commit = () => {
		const n = text.trim() === "" ? null : Number(text);
		if (n == null || Number.isFinite(n)) onSet(n);
		else setText(value == null ? "" : String(value));
	};
	return <input type="number" min={step} step={step} value={text} placeholder={placeholder} aria-label={label} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} className="border-input bg-well h-6 w-14 shrink-0 rounded-md border px-1.5 text-right font-mono text-[12.5px] tabular-nums disabled:opacity-50" />;
};
// Set by loop duration and fps; frame count is shown as their product
export const timingOf = (f: { fps: number | null; per: Record<string, { sec?: number; fps?: number }>; base: Record<string, { frames: number; fps: number }> }, a: string) => {
	const b = f.base[a], o = f.per[a] ?? {};
	const fps = o.fps ?? f.fps ?? b.fps, sec = o.sec ?? b.frames / b.fps;
	return { fps, sec, n: Math.max(1, Math.min(64, Math.round(sec * fps))) };
};
const FramesField: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const f = d.frames;
	const busy = !!snap.job;
	const anims = d.anims.filter((a) => f.base[a]);
	if (!anims.length) return <p className="text-muted-foreground text-[12px]">{t("A still image has one frame per direction.")}</p>;
	const r2 = (x: number) => String(Math.round(x * 100) / 100);
	return (
		<div className="flex flex-col gap-1 text-[12.5px]">
			<div className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
				<span className="min-w-0 flex-1" />
				<span className="w-14 text-right">{t("Time (s)")}</span>
				<span className="w-14 text-right">FPS</span>
				<span className="w-12 text-right">{t("Frames")}</span>
			</div>
			<div className="flex items-center gap-1.5">
				<span className="text-muted-foreground min-w-0 flex-1 truncate">{t("All motions")}</span>
				<span className="w-14" />
				<NumBox value={f.fps} placeholder="–" label={t("FPS for all motions")} disabled={busy} onSet={(n) => host.setTiming(null, "fps", n)} />
				<span className="w-12" />
			</div>
			{anims.map((a) => {
				const x = timingOf(f, a), o = f.per[a] ?? {}, name = d.animNames[a] ?? a;
				return (
					<div key={a} className="flex items-center gap-1.5">
						<span className="min-w-0 flex-1 truncate">{name}</span>
						<NumBox value={o.sec ?? null} step={0.05} placeholder={r2(x.sec)} label={t("{anim} cycle time (s)", { anim: name })} disabled={busy} onSet={(n) => host.setTiming(a, "sec", n)} />
						<NumBox value={o.fps ?? null} placeholder={r2(x.fps)} label={t("{anim} FPS", { anim: name })} disabled={busy} onSet={(n) => host.setTiming(a, "fps", n)} />
						<span className="text-muted-foreground w-12 text-right font-mono tabular-nums">{x.n}</span>
					</div>
				);
			})}
			<p className="text-muted-foreground text-[11.5px]">{t("Frame count is time × FPS. Empty fields use the model's default (dimmed text).")}</p>
		</div>
	);
};
// Animation stage pipeline: animation → frames → view → renderer → shading → version. Run from the single bar below
const PIPE: [PipeStep, string][] = [["anim", "Animation"], ["frames", "Frames"], ["view", "View angle"], ["render", "Renderer"], ["shade", "Shading"]];
const SHADE_NAME = { none: "No shading", baked: "Painted shading", live: "Real-time lighting" };
const PIPE_KEY = "zoetropixel-pipe-closed";
// View presets set both elevation and the direction list. Custom uses the slider plus the voxel stage's directions
type ViewPreset = "side" | "quarter" | "top" | "custom";
const PRESETS: [ViewPreset, string, string][] = [
	["side", "Side view", "Seen from the side. Two directions, left and right; turning toward the front shows more of the face and front of the body."],
	["quarter", "Quarter view", "Looks down at an angle. Eight directions."],
	["top", "Top-down", "Looks straight down from above. Four directions."],
	["custom", "Custom", "Set the view angle with the slider and the directions in the voxel stage."],
];
const SIDE_TURNS = [0, 15, 30];
const presetSummary = (d: { viewPreset: ViewPreset; sideTurn: number; elev: number; angles: number[] }) =>
	d.viewPreset === "side" ? t("Side view · turned {n}°", { n: d.sideTurn }) : d.viewPreset === "custom" ? t("Custom · {e}° · {n} directions", { e: d.elev, n: d.angles.length }) : t(PRESETS.find((x) => x[0] === d.viewPreset)![1]);
const ViewPresetField: FC<{ disabled?: boolean; compact?: boolean }> = ({ disabled, compact }) => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const cur = PRESETS.find((x) => x[0] === d.viewPreset)!;
	return (
		<div className={cn("flex min-w-0 flex-col gap-2", disabled && "opacity-60")}>
			<div role="radiogroup" aria-label={t("View preset")} className="grid grid-cols-4 gap-1">
				{PRESETS.map(([k, name, note]) => (
					<button key={k} type="button" role="radio" aria-checked={d.viewPreset === k} disabled={disabled} title={t(note)} onClick={() => host.setViewPreset(k)} className={cn("min-w-0 rounded-md border px-0.5 py-1 text-center text-[12px] leading-tight break-keep", d.viewPreset === k ? "border-primary/60 bg-primary/15 text-accent-foreground font-semibold" : "border-input text-muted-foreground enabled:hover:text-foreground")}>
						{t(name)}
					</button>
				))}
			</div>
			<p className="text-muted-foreground text-[12px]">{t(cur[2])}</p>
			{d.viewPreset === "side" ? (
				<div className="flex items-center gap-2 text-[12.5px]">
					<span className="text-muted-foreground shrink-0">{t("Toward front")}</span>
					<div role="radiogroup" aria-label={t("Angle turned toward the front")} className="border-input flex flex-1 overflow-hidden rounded-md border">
						{SIDE_TURNS.map((n) => (
							<button key={n} type="button" role="radio" aria-checked={d.sideTurn === n} disabled={disabled} onClick={() => host.setViewPreset("side", n)} className={cn("flex-1 py-0.5 font-mono tabular-nums", d.sideTurn === n ? "bg-primary/15 text-accent-foreground font-semibold" : "text-muted-foreground enabled:hover:text-foreground")}>
								{n}°
							</button>
						))}
					</div>
				</div>
			) : null}
			{d.viewPreset === "custom" ? <ViewField value={d.elev} disabled={disabled} compact={compact} onChange={(v) => host.set("elev", v)} /> : null}
		</div>
	);
};
const Sprite: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const p = d.pipe;
	const busy = !!snap.job;
	const [closed, setClosed] = useState<string[]>(() => JSON.parse(localStorage.getItem(PIPE_KEY) ?? "[]"));
	const toggle = (k: string) => {
		const next = closed.includes(k) ? closed.filter((x) => x !== k) : [...closed, k];
		localStorage.setItem(PIPE_KEY, JSON.stringify(next));
		setClosed(next);
	};
	const animName = (a: string) => d.animNames[a] ?? a;
	const frameOf = (a: string) => (d.frames.base[a] ? timingOf(d.frames, a).n : 0);
	const summary: Record<PipeStep, string> = {
		anim: d.anims.length ? d.anims.map(animName).join(" · ") : t("Still image"),
		frames: d.anims.length ? d.anims.map(frameOf).join(" · ") + t("Frames") : "–",
		view: presetSummary(d),
		render: d.rendererName,
		shade: t(SHADE_NAME[p.shading]),
	};
	const body: Record<PipeStep, ReactNode> = {
		anim: (
			<>
				<div className="flex flex-wrap gap-1">
					<Chip on={!d.anims.length} disabled={busy} onClick={() => host.setStill()}>
						{t("None (still image)")}
					</Chip>
					{Object.entries(d.animNames).map(([k, n]) => {
						const missing = d.has3d && !p.inModel.includes(k);
						return (
							<Chip key={k} on={d.anims.includes(k)} disabled={busy} title={[d.animDescs[k], missing ? t("This motion is not in the model yet. If you choose it, the agent makes the poses.") : ""].filter(Boolean).join("\n")} onClick={() => host.toggleAnim(k)}>
								{n}
								{missing ? <span className="bg-work size-1.5 rounded-full" /> : null}
							</Chip>
						);
					})}
				</div>
				{d.has3d && p.inModel.length < Object.keys(d.animNames).length ? (
					<p className="text-muted-foreground flex items-start gap-1.5 text-[12px]">
						<span className="bg-work mt-[5px] size-1.5 shrink-0 rounded-full" />
						{t("Marked motions are not in the model yet. If you choose one, the agent makes the poses.")}
					</p>
				) : null}
			</>
		),
		frames: <FramesField />,
		view: <ViewPresetField disabled={busy} compact />,
		render: d.has3d ? <AppPart part="renderer" /> : <p className="text-muted-foreground text-[12px]">{t("A voxel model is needed to change this.")}</p>,
		shade: d.has3d ? <AppPart part="shading" /> : <p className="text-muted-foreground text-[12px]">{t("A voxel model is needed to change this.")}</p>,
	};
	const changed = PIPE.filter(([k]) => p.steps[k]).map(([, n]) => t(n));
	const plan: ReactNode[] = [];
	if (!snap.hasVersion || p.missing.length)
		plan.push(
			<>
				<span className="bg-work-soft text-work-text rounded-full px-1.5 text-[10.5px] font-semibold">{t("Agent")}</span>
				{p.missing.length ? t("Make poses: {anims}", { anims: p.missing.map(animName).join(" · ") }) : t("Make motion poses")}
			</>,
		);
	plan.push(
		<>
			<span className="bg-primary/15 text-accent-foreground rounded-full px-1.5 text-[10.5px] font-semibold">{t("App")}</span>
			{t("Draw sheet · {a} · {n} directions", { a: d.anims.length ? t("{n} motions", { n: d.anims.length }) : t("Still image"), n: d.angles.length })}
		</>,
	);
	const dirty = !snap.hasVersion || p.pending;
	return (
		<Dense.Provider value={true}>
			<div className="flex flex-col">
				<p className="text-muted-foreground mb-2 text-[12px]">{t("Height {h}px · {n} directions (set in the voxel stage)", { h: d.height, n: d.angles.length })}</p>
				<ol className="flex flex-col">
					{PIPE.map(([k, n], i) => {
						const on = p.steps[k], open = !closed.includes(k);
						return (
							<li key={k} className="relative pb-3.5 pl-[26px] last:pb-1">
								{i < PIPE.length - 1 ? <span className={cn("absolute top-5 bottom-0 left-2 w-0.5", on ? "bg-work/45" : "bg-[#3b3e47]")} /> : null}
								<span className={cn("absolute top-0.5 left-0 grid size-[18px] place-items-center rounded-full border font-mono text-[10.5px] font-semibold", on ? "border-work/60 bg-work-soft text-work-text" : "bg-muted border-[#3b3e47] text-[#6f727c]")}>{i + 1}</span>
								<button type="button" aria-expanded={open} onClick={() => toggle(k)} className="flex h-[22px] w-full items-center gap-1.5 text-left">
									<b className="text-[12.5px] font-semibold">{t(n)}</b>
									{k === "anim" && p.missing.length ? <span className="bg-work-soft text-work-text rounded-full px-1.5 text-[10.5px] font-semibold">{t("Agent")}</span> : null}
									<span className="text-muted-foreground min-w-0 flex-1 truncate text-right text-[11.5px]">{summary[k]}</span>
								</button>
								{open ? <div className="flex min-w-0 flex-col gap-2 pt-1.5">{body[k]}</div> : null}
							</li>
						);
					})}
				</ol>
				<div className="sticky bottom-0 z-[1] -mx-3 mt-2 -mb-3.5 flex flex-col gap-2 border-t border-[#2c2e35] bg-[#23252b] px-3 pt-2.5 pb-3">
					{dirty ? (
						<>
							<div className="flex items-center gap-1.5 text-[12px]">
								<b className="font-semibold">{snap.hasVersion ? t("New version") : t("First version")}</b>
								<span className="text-muted-foreground font-mono">{snap.hasVersion ? `v${d.current} → v${p.next}` : `v${p.next}`}</span>
								<span className="grow" />
								<span className="text-muted-foreground min-w-0 truncate text-[11.5px]">{changed.length ? t("{steps} changed", { steps: changed.join(" · ") }) : p.other ? t("Settings of another stage changed") : null}</span>
							</div>
							<ol className="flex flex-col gap-1 text-[12px]">
								{plan.map((x, i) => (
									<li key={i} className="flex items-center gap-1.5">
										<span className="text-muted-foreground w-3 font-mono">{i + 1}</span>
										{x}
									</li>
								))}
							</ol>
							<div className="flex gap-1.5">
								{snap.hasVersion ? (
									<button type="button" onClick={() => host.pipeRevert()} disabled={busy} className="border-input bg-muted hover:bg-accent h-8 flex-1 rounded-md border text-[12.5px] disabled:opacity-40">
										{t("Undo")}
									</button>
								) : null}
								<div className="flex flex-[2] [&>button]:w-full">
									<Primary onClick={() => host.pipeRun()} disabled={busy || !d.has3d}>
										<FilmIcon className="size-3.5" />
										{snap.hasVersion ? t("Make new version") : t("Make sprite")}
									</Primary>
								</div>
							</div>
						</>
					) : (
						<>
							<div className="flex items-center gap-1.5 text-[12px]">
								<b className="font-semibold">{t("current version")}</b>
								<span className="text-muted-foreground font-mono">v{d.current}</span>
							</div>
							<p className="text-muted-foreground text-[12px]">{t("Settings match v{n}. Change a step to make a new version here.", { n: d.current ?? "" })}</p>
						</>
					)}
				</div>
			</div>
		</Dense.Provider>
	);
};

// ---------- Candidate images ----------
const Cands: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	// While generating, reserve slots for incoming candidates (appended after existing ones)
	const slots = d.generating ? Math.max(d.candTarget, d.cands.length) : d.cands.length;
	return (
		<>
			<div role="listbox" aria-label={t("Candidate images")} className="grid grid-cols-4 gap-1.5">
				{Array.from({ length: slots }, (_, k) => {
					const c = d.cands[k];
					if (!c) return <div key={k} className="aspect-square animate-pulse rounded-md bg-[#2b2d34]" />;
					const on = d.stage === "image" && d.sel === c.i;
					return (
						<button key={c.i} type="button" role="option" aria-selected={on} title={t("View candidate {n}", { n: c.i + 1 })} onClick={() => host.pickCand(c.i)} className={cn("relative aspect-square overflow-hidden rounded-md border-2 transition-colors", on ? "border-primary" : "border-transparent hover:border-[#4a4d57]")}>
							<img src={c.url} alt={t("Candidate {n}", { n: c.i + 1 })} className="size-full object-cover [image-rendering:pixelated]" draggable={false} />
							<span className="absolute top-0.5 left-0.5 rounded bg-black/70 px-1 font-mono text-[11px] font-bold text-white">{c.i + 1}</span>
							{c.i === d.concept ? <span className="bg-ok absolute inset-x-0 bottom-0 text-center text-[11px] font-bold text-[#0d2a14]">{t("Reference")}</span> : d.concept === null && c.i === d.suggest ? <span className="bg-work absolute inset-x-0 bottom-0 text-center text-[11px] font-bold text-[#2a1405]">{t("Recommended")}</span> : null}
						</button>
					);
				})}
			</div>
			{d.phase === "pick" && d.sel !== null && !snap.job ? (
				<Primary onClick={() => host.chooseCand(d.sel!)}>
					<BoxIcon className="size-3.5" />
					{t("Make voxel from candidate {n}", { n: d.sel + 1 })}
				</Primary>
			) : null}
			{d.phase !== "pick" && d.sel !== null && d.concept !== null && d.sel !== d.concept ? (
				<Primary onClick={() => host.chooseCand(d.sel!)} disabled={!!snap.job}>
					{t("Remake from this candidate")}
				</Primary>
			) : null}
		</>
	);
};

// ---------- Voxel model ----------
const DIRS: Dir[] = ["s", "sw", "w", "nw", "n", "ne", "e", "se"];
const Voxel: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const [sizeV, setSizeV] = useVariant("size", "A");
	const [dirV, setDirV] = useVariant("dir", "A");
	if (!d.voxel) return <p className="text-muted-foreground text-[13px]">{t("Making the voxel model.")}</p>;
	const i = DIRS.indexOf(d.turn);
	const busy = !!snap.job;
	const picking = d.phase === "voxel";
	// Turntable's 8 directions go in 45° steps from 0° (front)
	const turnAngle = i * 45;
	const inSet = d.angles.includes(turnAngle);
	return (
		<>
		{d.has3d ? (
			<p className="text-muted-foreground text-[13px]">{t("Drag in the center view to rotate the model. The corner image is the actual sprite at that angle.")}</p>
		) : (
		<div className="flex items-center gap-2">
			<IconBtn label={t("Rotate left")} onClick={() => host.setTurn(DIRS[(i + 7) % 8]!)}>
				<RotateCcwIcon className="size-3.5" />
			</IconBtn>
			<Dial value={d.turn} onPick={(x) => host.setTurn(x)} names={d.dirNames} />
			<IconBtn label={t("Rotate right")} onClick={() => host.setTurn(DIRS[(i + 1) % 8]!)}>
				<RotateCwIcon className="size-3.5" />
			</IconBtn>
			<span className="text-muted-foreground text-[13px]">{t("Direction: {dir}", { dir: d.dirNames[d.turn] })}</span>
			<span className="grow" />
			{picking ? (
				<button
					type="button"
					aria-pressed={inSet}
					disabled={busy}
					onClick={() => host.toggleAngle(turnAngle)}
					className={cn("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors disabled:opacity-40", inSet ? "border-primary bg-primary/15 text-foreground" : "border-input bg-well hover:bg-white/6")}
				>
					{inSet ? <CheckIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
					{inSet ? t("Output direction") : t("Add this direction")}
				</button>
			) : null}
		</div>
		)}
		{picking ? (
			<>
				<Field label={t("Output directions")} extra={<VariantPick value={dirV} onPick={setDirV} items={DIR_VARIANTS} />}>
					<DirField angles={d.angles} disabled={busy} onChange={(a) => host.set("angles", a)} variant={dirV} />
				</Field>
				<Field label={t("Height")} extra={<VariantPick value={sizeV} onPick={setSizeV} items={SIZE_VARIANTS} />}>
					<SizeField value={d.height} disabled={busy} onChange={(v) => host.set("height", v)} variant={sizeV} />
				</Field>
				{d.refit ? (
					<Primary onClick={() => host.approveVoxel()} disabled={busy}>
						<BoxIcon className="size-3.5" />
						{t("Refit voxels to {h}px", { h: d.height })}
					</Primary>
				) : (
					<Primary onClick={() => host.approveVoxel()} disabled={busy}>
						<FilmIcon className="size-3.5" />
						{t("Use these directions")} ({t("{n} directions", { n: d.angles.length })} · {d.height}px)
					</Primary>
				)}
			</>
		) : null}
		</>
	);
};

// ---------- Animation ----------
// Chat animation panel: summary of built versions. Playback, frames, direction and compare live in the bar under the canvas
const Anim: FC = () => {
	const { snap } = useHost();
	const d = snap.doc;
	const v = d.shown;
	if (!v) return <p className="text-muted-foreground text-[13px]">{t("Making the version.")}</p>;
	return (
		<p className="text-[13px]">
			{v.anims.length ? t("v{n} · {anims} · {dirs} directions", { n: v.n, anims: v.anims.map((a) => d.animNames[a] ?? a).join(" · "), dirs: d.angles.length }) : t("v{n} · Still image · One image per direction", { n: v.n })}
			<span className="text-muted-foreground block text-[12px]">{t("Playback, frames, direction and comparison are in the bar below the canvas.")}</span>
		</p>
	);
};

// ---------- Export ----------
const FMTS: [string, string][] = [
	["pix", "Game sprite (.pix)"],
	["png", "PNG sheet + JSON"],
	["gif", "Animated GIF"],
];
const Export: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const e = d.ex;
	if (!e) return null;
	if (e.done)
		return (
			<p className="flex items-center gap-2 text-[13px]">
				<CheckIcon className="text-ok size-3.5 shrink-0" />
				<span className="min-w-0 font-mono break-all">{e.done}</span>
			</p>
		);
	return (
		<>
			<Field label={t("Engine")}>
				<Seg label={t("Engine")} items={[["basic", t("General")], ["godot", "Godot 4"]] as [string, string][]} value={e.engine} onPick={(v) => host.exSet("engine", v)} />
				<span className="text-muted-foreground text-[12.5px]">{e.engine === "godot" ? t("PNG sheet + SpriteFrames (.tres). Assign it directly to an AnimatedSprite2D.") : t("Formats that work with any game engine")}</span>
			</Field>
			{e.engine === "basic" ? (
				<Field label={t("Format")}>
					<Seg label={t("Format")} items={FMTS.map(([k]) => [k, k.toUpperCase()] as [string, string])} value={e.fmt} onPick={(v) => host.exSet("fmt", v)} />
					<span className="text-muted-foreground text-[12.5px]">{t(FMTS.find(([k]) => k === e.fmt)![1])}</span>
				</Field>
			) : null}
			{e.engine === "godot" || e.fmt === "png" ? (
				<Field label={t("Lighting")}>
					<div className="flex flex-wrap gap-1">
						<Chip on={e.albedo && e.maps} disabled={!e.maps} onClick={() => host.exSet("albedo", !e.albedo)}>
							{t("Unshaded color sheet")}
						</Chip>
						<Chip on={e.normal && e.maps} disabled={!e.maps} onClick={() => host.exSet("normal", !e.normal)}>
							{t("Normal map")}
						</Chip>
					</div>
					<span className="text-muted-foreground text-[12.5px]">
						{!e.maps ? t("This version has no unshaded color sheet or normal map. A new version renders both.") : e.engine === "godot" && e.normal ? t("Packed into a CanvasTexture with the normal map. The game's Light2D nodes light it.") : t("Used when the game engine's 2D lights light the sprite.")}
					</span>
				</Field>
			) : null}
			<Field label={t("Version")}>
				<select value={e.ver} onChange={(x) => host.exSet("ver", Number(x.target.value))} className="border-input bg-well h-8 w-full min-w-0 rounded-md border px-2 text-[13px]">
					{[...d.versions].reverse().map((v) => (
						<option key={v.n} value={v.n}>
							v{v.n}
							{v.n === d.current ? ` (${t("current version")})` : ""} — {v.note}
						</option>
					))}
				</select>
			</Field>
			<div className="flex flex-wrap gap-x-4 gap-y-3">
				{d.anims.length ? (
				<Field label={t("Animation")}>
					<div className="flex flex-wrap gap-1">
						{d.anims.map((a) => (
							<Chip key={a} on={e.anims.includes(a)} onClick={() => host.exToggleAnim(a)}>
								{d.animNames[a]}
							</Chip>
						))}
					</div>
				</Field>
				) : null}
				<Field label={t("Direction")}>
					<span className="text-[13px]">
						{e.dirNames.join(" · ")}
						{e.skipped ? <span className="text-muted-foreground"> ({t("{n} directions without example images are left out", { n: e.skipped })})</span> : null}
					</span>
				</Field>
			</div>
			<Field label={t("Game folder")}>
				<div className="flex min-w-0 items-center gap-2">
					<span className={`min-w-0 flex-1 truncate font-mono text-[12.5px] ${e.dir ? "" : "text-muted-foreground"}`} title={e.dir ?? undefined}>
						{e.dir ?? t("Not selected")}
					</span>
					<button type="button" onClick={() => host.exPickDir()} className="border-input bg-well hover:bg-accent h-8 shrink-0 rounded-md border px-2.5 text-[13px]">
						{t("Change…")}
					</button>
				</div>
			</Field>
			<Field label={t("File name")}>
				<div className="border-input bg-well focus-within:border-primary/70 flex h-8 items-center overflow-hidden rounded-md border">
					<input value={e.name} spellCheck={false} onChange={(x) => host.exSet("name", x.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none" aria-label={t("File name")} />
					<span className="text-muted-foreground border-border grid h-full place-items-center border-s px-2 font-mono text-[12.5px]">{e.ext}</span>
				</div>
				{e.names.length > 1 || e.names[0] !== e.name ? (
					<div className="flex flex-wrap items-center gap-1" aria-label={t("Name options")}>
						<span className="text-muted-foreground text-[12.5px]">{t("Name options")}</span>
						{e.names.map((n) => (
							<Chip key={n} on={n === e.name} onClick={() => host.exSet("name", n)}>
								<span className="font-mono">{n}</span>
							</Chip>
						))}
					</div>
				) : null}
				<span className="text-muted-foreground truncate font-mono text-[12.5px]">{e.summary}</span>
			</Field>
			{e.warn ? (
				<p className="flex items-center gap-1.5 rounded-md bg-[#ff7d66]/10 px-2 py-1.5 text-[13px] text-[#ff9a87]">
					<TriangleAlertIcon className="size-3.5 shrink-0" />
					{t("{file} already exists in the game folder. Exporting overwrites it.", { file: e.name.trim() + e.ext })}
				</p>
			) : null}
			<Primary onClick={() => host.exRun()} disabled={e.busy || !e.name.trim() || (d.anims.length > 0 && !e.anims.length)}>
				<UploadIcon className="size-3.5" />
				{t("Export")}
			</Primary>
		</>
	);
};

// Chat export panel (older files): settings are in the export dialog
const ExportNote: FC = () => {
	const { host, snap } = useHost();
	return (
		<Primary onClick={() => host.openExport()} disabled={!snap.hasVersion || !!snap.job}>
			<UploadIcon className="size-3.5" />
			{t("Open export window")}
		</Primary>
	);
};
const BODY: Record<PanelKind, FC> = { setup: Setup, palette: PaletteStep, view: ViewStep, size: SizeStep, cands: Cands, voxel: Voxel, sprite: Sprite, anim: Anim, export: ExportNote };

// Export dialog: opened from the top bar button, ⌘E, or an agent request
export const ExportDialog: FC = () => {
	const { host, snap } = useHost();
	const e = snap.doc.ex;
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!e) return;
		box.current?.focus();
		const key = (x: KeyboardEvent) => x.key === "Escape" && (x.preventDefault(), x.stopPropagation(), host.exClose());
		addEventListener("keydown", key, true);
		return () => removeEventListener("keydown", key, true);
	}, [!!e, host]);
	if (!e) return null;
	return createPortal(
		<div className="chat-root fixed inset-0 z-50 grid place-items-center bg-black/55 text-[13px] leading-normal" onMouseDown={(x) => x.target === x.currentTarget && host.exClose()}>
			<div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("Export")} className="bg-card text-foreground flex max-h-[calc(100vh-80px)] w-[min(460px,calc(100vw-48px))] flex-col overflow-hidden rounded-lg border border-[#3b3e47] shadow-2xl outline-none">
				<div className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
					<UploadIcon className="text-muted-foreground size-4" />
					<span className="flex-1 text-[14px] font-semibold">{t("Export")}</span>
					<button type="button" onClick={() => host.exClose()} disabled={e.busy} title={t("Close (Esc)")} aria-label={t("Close")} className="text-muted-foreground hover:text-foreground grid size-7 place-items-center rounded-md hover:bg-white/5">
						<XIcon className="size-4" />
					</button>
				</div>
				<div className="flex min-h-0 flex-col gap-4 overflow-auto p-4">
					<Export />
					{e.done ? (
						<button type="button" onClick={() => host.exClose()} className="border-input bg-well hover:bg-accent h-8 rounded-md border text-[13px]">
							{t("Close")}
						</button>
					) : null}
				</div>
			</div>
		</div>,
		document.body,
	);
};


// ---------- Setting chips above the composer: reopen panels shown so far ----------
// Palette, view and size can change after creation; affected stages are rebuilt with the rebuild button
const REDO_FOR: Record<RedoKind, PanelKind[]> = { refit: ["size", "setup"], sprite: ["palette", "view", "size", "setup", "sprite"], cands: ["palette", "setup"] };
const RedoRow: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	if (!d.created) return null;
	const busy = !!snap.job;
	const label: Record<RedoKind, string> = { refit: t("Refit voxels to {h}px", { h: d.height }), sprite: t("Remake sprites with the changed settings"), cands: t("Draw more candidates with the new palette") };
	return (
		<>
			<p className="text-muted-foreground text-[12.5px]">{t("Changed values apply to what is made next. Existing candidates, voxels and versions stay as they are until you remake them.")}</p>
			{d.redo.map((r) => (
				<Primary key={r} onClick={() => host.redo(r)} disabled={busy}>
					{r === "refit" ? <BoxIcon className="size-3.5" /> : r === "sprite" ? <FilmIcon className="size-3.5" /> : <ImagesIcon className="size-3.5" />}
					{label[r]}
				</Primary>
			))}
		</>
	);
};
const ReBody: FC<{ kind: PanelKind }> = ({ kind }) => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const busy = !!snap.job;
	const [sizeV, setSizeV] = useVariant("size", "A");
	// Still in that stage: show the original panel (including the confirm button)
	if (!d.created && d.setupStep === kind) {
		const B = BODY[kind];
		return <B />;
	}
	if (kind === "palette")
		return (
			<>
				<PaletteField disabled={busy} />
				<RedoRow />
			</>
		);
	if (kind === "view")
		return (
			<>
				<ViewPresetField disabled={busy} />
				<RedoRow />
			</>
		);
	if (kind === "size")
		return (
			<>
				<Field label={t("Height")} extra={<VariantPick value={sizeV} onPick={setSizeV} items={SIZE_VARIANTS} />}>
					<SizeField value={d.height} disabled={busy} onChange={(v) => host.set("height", v)} variant={sizeV} />
				</Field>
				<RedoRow />
			</>
		);
	const B = BODY[kind];
	return <B />;
};
// ---------- Inspector (left column): collapsible panels for the current stage ----------
const STAGE_PANELS: Record<Stage, PanelKind[]> = { image: ["setup", "palette", "view", "size", "cands"], voxel: ["voxel"], anim: [] };
// Parts rendered by the app (DOM): render settings and voxel editing. Remounted on every state change
const AppPart: FC<{ part: "renderer" | "shading" | "voxedit" }> = ({ part }) => {
	const { host, snap } = useHost();
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		ref.current?.replaceChildren(host.inspectorPart(part));
	}, [host, snap, part]);
	return <div ref={ref} />;
};
// Section header: collapse arrow, icon, name. Collapsed state is remembered by the app
// redo: if changing this section's settings requires rebuilding a stage, show a rebuild button in the header
type Redo = { label: string; run: () => void; disabled: boolean };
const InspSection: FC<{ id: string; title: string; icon: LucideIcon; redo?: Redo | null; children: ReactNode }> = ({ id, title, icon: Icon, redo, children }) => {
	const key = `zoetropixel-insp-${id}`;
	const [open, setOpen] = useState(() => localStorage.getItem(key) !== "0");
	const toggle = () => (localStorage.setItem(key, open ? "0" : "1"), setOpen(!open));
	return (
		<section className="border-b border-[#2a2c33]">
			<div className="flex h-8 items-center bg-[#25272d] pr-1.5 hover:bg-[#2b2d34]">
				<button type="button" aria-expanded={open} onClick={toggle} className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[12.5px] font-semibold">
					<ChevronDownIcon className={cn("text-muted-foreground size-3.5 shrink-0 transition-transform", !open && "-rotate-90")} />
					<Icon className="text-muted-foreground size-3.5 shrink-0" />
					<span className="min-w-0 flex-1 truncate">{title}</span>
				</button>
				{redo ? (
					<button type="button" onClick={redo.run} disabled={redo.disabled} title={redo.label} aria-label={redo.label} className="bg-work-soft text-work-text enabled:hover:bg-work/25 flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold disabled:opacity-40">
						<RotateCwIcon className="size-3" />
						{t("Remake")}
					</button>
				) : null}
			</div>
			{open ? <div className="flex min-w-0 flex-col gap-2.5 px-3 pt-2.5 pb-3.5">{children}</div> : null}
		</section>
	);
};
// While working, the whole inspector is inert; the top shows the current task, elapsed time and stop
const JOB_NAME: Record<Stage, string> = { image: "Drawing image candidates", voxel: "Making the voxel model", anim: "Making the sprite" };
const JobBanner: FC = () => {
	const { host, snap } = useHost();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	const job = snap.job!;
	const sec = Math.max(0, Math.round((now - job.started) / 1000));
	const last = job.steps.at(-1)?.label;
	return (
		<div role="status" className="border-work/50 bg-work-soft sticky top-0 z-[2] flex items-start gap-2 border-b px-3 py-2.5">
			<Loader2Icon className="text-work-text mt-0.5 size-4 shrink-0 animate-spin" />
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<b className="text-work-text text-[12.5px] font-semibold">{t(snap.doc.jobStage ? JOB_NAME[snap.doc.jobStage] : "Working")}</b>
				<span className="text-muted-foreground truncate text-[12px]">{last ? `${last} · ` : ""}{t("{s} s", { s: sec })}</span>
				<span className="text-muted-foreground text-[12px]">{t("You can change settings again when it finishes.")}</span>
			</div>
			{job.cancellable ? (
				<button type="button" onClick={() => host.cancel()} className="border-input bg-muted hover:bg-accent h-7 shrink-0 rounded-md border px-2.5 text-[12px]">
					{t("Stop")}
				</button>
			) : null}
		</div>
	);
};
export const Inspector: FC = () => {
	const { snap } = useHost();
	if (!snap.job) return <InspectorBody />;
	return (
		<div className="flex flex-col">
			<JobBanner />
			<div inert aria-busy="true" className="pointer-events-none opacity-45 select-none">
				<InspectorBody />
			</div>
		</div>
	);
};
const InspectorBody: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const busy = !!snap.job;
	const redoLabel: Record<RedoKind, string> = { refit: t("Refit voxels to {h}px", { h: d.height }), sprite: t("Remake sprites with the changed settings"), cands: t("Draw more candidates with the new palette") };
	// Stage to rebuild due to this section's settings (earliest first if several)
	const redoFor = (k: PanelKind): Redo | null => {
		const r = d.redo.find((x) => REDO_FOR[x].includes(k));
		return r ? { label: redoLabel[r], run: () => host.redo(r), disabled: busy } : null;
	};
	const kinds = STAGE_PANELS[d.stage].filter((k) => d.reached.includes(k));
	// The animation stage is a single pipeline (the run bar handles rebuilding)
	const pipe = d.stage === "anim" && d.has3d;
	const voxedit = d.stage === "voxel" && d.has3d;
	if (!kinds.length && !pipe && !voxedit) return <p className="text-muted-foreground p-3 text-[12.5px]">{t("This step has no settings to edit yet. Panels the agent opens in the chat also appear here.")}</p>;
	if (pipe)
		return (
			<div className="px-3 pt-3 pb-3.5 text-[13px]">
				<Sprite />
			</div>
		);
	const section = (k: PanelKind) => (
		<InspSection key={k} id={k} title={t(PANEL[k].name)} icon={PANEL[k].icon} redo={redoFor(k)}>
			<ReBody kind={k} />
		</InspSection>
	);
	return (
		<Dense.Provider value={true}>
			<div className="flex flex-col text-[13px]">
				{voxedit ? (
					<InspSection id="voxedit" title={t("Voxel editing")} icon={BoxIcon}>
						<AppPart part="voxedit" />
					</InspSection>
				) : null}
				{kinds.map(section)}
			</div>
		</Dense.Provider>
	);
};
