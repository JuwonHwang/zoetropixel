import { cn } from "cn";
import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useState, type FC, type ReactNode } from "react";
import type { Method } from "./host";
import { t } from "./i18n";

// Height and direction fields for creation settings. The right control is undecided, so several variants are selectable (choice is remembered by the app)

export function useVariant(key: string, def: string): [string, (v: string) => void] {
	const k = `zoetropixel-variant-${key}`;
	const [v, setV] = useState(() => localStorage.getItem(k) ?? def);
	return [v, (x) => (localStorage.setItem(k, x), setV(x))];
}

export const VariantPick: FC<{ value: string; onPick: (v: string) => void; items: [string, string][] }> = ({ value, onPick, items }) => (
	<span role="radiogroup" aria-label={t("Control variant")} className="ms-auto flex items-center gap-0.5">
		<span className="text-muted-foreground me-1 text-[11.5px] font-medium">{t("Variant")}</span>
		{items.map(([k, name]) => (
			<button key={k} type="button" role="radio" aria-checked={value === k} title={t(name)} onClick={() => onPick(k)} className={cn("grid h-5 min-w-5 place-items-center rounded px-1 font-mono text-[11.5px] font-bold transition-colors", value === k ? "bg-[#34363e] text-white" : "text-muted-foreground hover:text-foreground")}>
				{k}
			</button>
		))}
	</span>
);

const NumBox: FC<{ value: number; min: number; max: number; unit?: string; disabled?: boolean; onChange: (v: number) => void; label: string; stepper?: boolean }> = ({ value, min, max, unit, disabled, onChange, label, stepper }) => {
	const [text, setText] = useState(String(value));
	useEffect(() => setText(String(value)), [value]);
	const commit = (s: string) => {
		const n = Math.round(Number(s));
		if (Number.isFinite(n) && s.trim() !== "") onChange(Math.min(max, Math.max(min, n)));
		else setText(String(value));
	};
	const step = (k: number) => onChange(Math.min(max, Math.max(min, value + k)));
	return (
		<div className={cn("border-input bg-well focus-within:border-primary/70 flex h-8 w-fit items-center overflow-hidden rounded-md border", disabled && "opacity-50")}>
			{stepper ? (
				<button type="button" aria-label={t("{label}: decrease", { label })} disabled={disabled || value <= min} onClick={() => step(-1)} className="text-muted-foreground enabled:hover:text-foreground grid h-full w-7 place-items-center enabled:hover:bg-white/5 disabled:opacity-40">
					<MinusIcon className="size-3.5" />
				</button>
			) : null}
			<input
				value={text}
				disabled={disabled}
				inputMode="numeric"
				aria-label={label}
				spellCheck={false}
				onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ""))}
				onBlur={(e) => commit(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
					if (e.key === "ArrowUp") (e.preventDefault(), step(e.shiftKey ? 8 : 1));
					if (e.key === "ArrowDown") (e.preventDefault(), step(e.shiftKey ? -8 : -1));
				}}
				className="h-full w-11 bg-transparent text-center font-mono text-[13px] tabular-nums outline-none"
			/>
			{unit ? <span className="text-muted-foreground pe-2 font-mono text-[12px]">{unit}</span> : null}
			{stepper ? (
				<button type="button" aria-label={t("{label}: increase", { label })} disabled={disabled || value >= max} onClick={() => step(1)} className="text-muted-foreground enabled:hover:text-foreground border-input grid h-full w-7 place-items-center border-s enabled:hover:bg-white/5 disabled:opacity-40">
					<PlusIcon className="size-3.5" />
				</button>
			) : null}
		</div>
	);
};

const Pill: FC<{ on: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; title?: string }> = ({ on, onClick, disabled, children, title }) => (
	<button type="button" aria-pressed={on} disabled={disabled} title={title} onClick={onClick} className={cn("h-6 rounded-md border px-2 font-mono text-[12.5px] font-medium tabular-nums transition-colors disabled:cursor-default", on ? "border-primary/60 bg-primary/15 text-accent-foreground" : "border-input text-muted-foreground enabled:hover:text-foreground")}>
		{children}
	</button>
);

// ---------- Frame size (px) ----------
export type Cell = { w: number; h: number };
const CELL_MIN = 8;
const CELL_MAX = 512;
const up8 = (n: number) => Math.max(CELL_MIN, Math.ceil(n / 8) * 8);
// Auto: each version's frame fits all its poses. Fixed: every frame is w×h; parts outside are cut off
export const FrameSizeField: FC<{ value: Cell | null; height: number; current: Cell | null; disabled?: boolean; onChange: (v: Cell | null) => void }> = ({ value, height, current, disabled, onChange }) => {
	// Switching to fixed starts from the current version's size (rounded up to 8) or 1.5 × the height
	const start = (): Cell => (current ? { w: up8(current.w), h: up8(current.h) } : { w: up8(height * 1.5), h: up8(height * 1.5) });
	return (
		<div className="flex w-full flex-col gap-1.5">
			<div role="radiogroup" aria-label={t("Frame size")} className="flex items-center gap-1">
				<Pill on={!value} disabled={disabled} onClick={() => onChange(null)}>
					{t("Auto")}
				</Pill>
				<Pill on={!!value} disabled={disabled} onClick={() => value || onChange(start())}>
					{t("Fixed")}
				</Pill>
				{value ? (
					<span className="ms-2 flex items-center gap-1.5">
						<NumBox value={value.w} min={CELL_MIN} max={CELL_MAX} disabled={disabled} onChange={(w) => onChange({ ...value, w })} label={t("Frame width")} />
						<span className="text-muted-foreground text-[12px]">×</span>
						<NumBox value={value.h} min={CELL_MIN} max={CELL_MAX} unit="px" disabled={disabled} onChange={(h) => onChange({ ...value, h })} label={t("Frame height")} />
					</span>
				) : null}
			</div>
			<p className="text-muted-foreground text-[12px] leading-snug">
				{value
					? t("Every frame is this size in every direction. Parts of a pose outside it are cut off, and the agent is asked to keep poses inside it.")
					: current
						? t("Each version's frame is the size that holds all its poses. The current version is {w}×{h}px.", { w: current.w, h: current.h })
						: t("Each version's frame is the size that holds all its poses.")}
			</p>
		</div>
	);
};

// ---------- 3D method: the engine's asset (shapes on bones), or a model made of cells (voxels) or of shapes (mesh) drawn by the app ----------
export type { Method };
export const MethodField: FC<{ value: Method; disabled?: boolean; onChange: (v: Method) => void }> = ({ value, disabled, onChange }) => (
	<div role="radiogroup" aria-label={t("3D method")} className="flex items-center gap-1">
		<Pill on={value === "engine"} disabled={disabled} onClick={() => onChange("engine")}>
			{t("Engine")}
		</Pill>
		<Pill on={value === "voxel"} disabled={disabled} onClick={() => onChange("voxel")} title={t("The agent builds the model from cells (voxels). You can edit cells by hand.")}>
			{t("Voxel")}
		</Pill>
		<Pill on={value === "mesh"} disabled={disabled} onClick={() => onChange("mesh")} title={t("The agent builds the model from shapes such as boxes, spheres, cylinders, limbs and turned profiles, so curves and thin parts keep their shape at any size. Cells cannot be edited by hand.")}>
			{t("Mesh")}
		</Pill>
	</div>
);

// ---------- Height (px) ----------
export const SIZE_VARIANTS: [string, string][] = [
	["A", "Input + presets"],
	["B", "Slider"],
	["C", "Pick from size descriptions"],
];
const SIZE_MIN = 8;
const SIZE_MAX = 256;
const PRESETS = [16, 24, 32, 48, 64];
const SIZE_NOTES: [number, string][] = [
	[16, "Small tile-game size. A face is two or three pixels, and props read only as solid shapes."],
	[24, "The face, hands, and one prop are barely distinguishable."],
	[32, "Facial expressions, clothing patterns, and weapon shapes are visible. With many directions and animations, the amount to draw grows considerably."],
	[48, "Detailed pixel art. Animations look smooth, but it is hard to show many sprites on screen at once."],
];

export const SizeField: FC<{ value: number; disabled?: boolean; onChange: (v: number) => void; variant: string }> = ({ value, disabled, onChange, variant }) => {
	if (variant === "B")
		return (
			<div className="flex w-full flex-col gap-1">
				<div className="flex items-center gap-2.5">
					<input type="range" min={SIZE_MIN} max={128} value={Math.min(value, 128)} disabled={disabled} aria-label={t("Height")} onChange={(e) => onChange(Number(e.target.value))} className="accent-primary min-w-0 flex-1" />
					<NumBox value={value} min={SIZE_MIN} max={SIZE_MAX} unit="px" disabled={disabled} onChange={onChange} label={t("Height")} />
				</div>
				<div className="relative h-4 me-[88px]">
					{PRESETS.map((p) => (
						<button key={p} type="button" disabled={disabled} onClick={() => onChange(p)} style={{ left: `${((p - SIZE_MIN) / (128 - SIZE_MIN)) * 100}%` }} className={cn("absolute -translate-x-1/2 font-mono text-[11.5px] tabular-nums", value === p ? "text-accent-foreground font-bold" : "text-muted-foreground enabled:hover:text-foreground")}>
							{p}
						</button>
					))}
				</div>
			</div>
		);
	if (variant === "C") {
		const custom = !SIZE_NOTES.some(([p]) => p === value);
		return (
			<div role="radiogroup" aria-label={t("Height")} className="flex w-full flex-col gap-1">
				{SIZE_NOTES.map(([p, note]) => (
					<button key={p} type="button" role="radio" aria-checked={value === p} disabled={disabled} onClick={() => onChange(p)} className={cn("flex items-start gap-2.5 rounded-md border px-2 py-1.5 text-left transition-colors disabled:cursor-default", value === p ? "border-primary/60 bg-primary/12" : "border-input enabled:hover:bg-white/5")}>
						<b className="w-10 shrink-0 pt-px font-mono text-[13px] tabular-nums">{p}px</b>
						<span className="text-muted-foreground text-[12.5px] leading-snug">{t(note)}</span>
					</button>
				))}
				<div className={cn("flex items-center gap-2.5 rounded-md border px-2 py-1", custom ? "border-primary/60 bg-primary/12" : "border-input")}>
					<b className="w-10 shrink-0 text-[12.5px]">{t("Custom")}</b>
					<NumBox value={value} min={SIZE_MIN} max={SIZE_MAX} unit="px" disabled={disabled} onChange={onChange} label={t("Custom height")} />
				</div>
			</div>
		);
	}
	return (
		<div className="flex flex-wrap items-center gap-2">
			<NumBox value={value} min={SIZE_MIN} max={SIZE_MAX} unit="px" disabled={disabled} onChange={onChange} label={t("Height")} stepper />
			<div className="flex gap-1">
				{PRESETS.map((p) => (
					<Pill key={p} on={value === p} disabled={disabled} onClick={() => onChange(p)}>
						{p}
					</Pill>
				))}
			</div>
		</div>
	);
};

// ---------- Directions ----------
// Angles in degrees. 0 = front (down), clockwise on screen (90 = left, 180 = back, 270 = right)
export const DIR_VARIANTS: [string, string][] = [
	["A", "Pick by count"],
	["B", "Click on a dial"],
	["C", "Type angles"],
];
const norm = (a: number) => +(((a % 360) + 360) % 360).toFixed(1);
export const evenAngles = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => norm(offset + (360 / n) * i));
const sorted = (a: number[]) => [...new Set(a.map(norm))].sort((x, y) => x - y);
const NAMED: Record<number, string> = { 0: "Front", 45: "Front left", 90: "Left", 135: "Back left", 180: "Back", 225: "Back right", 270: "Right", 315: "Front right" };
export const angleName = (a: number) => (NAMED[a] !== undefined ? t(NAMED[a]) : `${a}°`);
const sameSet = (a: number[], b: number[]) => a.length === b.length && sorted(a).every((x, i) => x === sorted(b)[i]);
// Angle between the two closest directions
const minGap = (a: number[]) => (a.length < 2 ? 360 : Math.min(...sorted(a).map((x, i, s) => (i ? x - s[i - 1]! : x + 360 - s.at(-1)!))));

const pos = (a: number, r: number, c: number) => [c - r * Math.sin((a * Math.PI) / 180), c + r * Math.cos((a * Math.PI) / 180)] as const;

const Dial: FC<{ angles: number[]; size: number; onAdd?: (a: number) => void; onRemove?: (a: number) => void; disabled?: boolean }> = ({ angles, size, onAdd, onRemove, disabled }) => {
	const c = size / 2;
	const r = c - 9;
	const [hover, setHover] = useState<number | null>(null);
	const live = !!onAdd && !disabled;
	const angleAt = (e: React.MouseEvent<SVGSVGElement>) => {
		const b = e.currentTarget.getBoundingClientRect();
		const x = ((e.clientX - b.left) / b.width) * size - c;
		const y = ((e.clientY - b.top) / b.height) * size - c;
		// Dial snaps to 5°, or 1° with Shift
		const step = e.shiftKey ? 1 : 5;
		return norm(Math.round(((Math.atan2(-x, y) * 180) / Math.PI) / step) * step);
	};
	const near = (a: number) => angles.find((x) => Math.min(Math.abs(x - a), 360 - Math.abs(x - a)) < 6);
	return (
		<svg
			width={size}
			height={size}
			viewBox={`0 0 ${size} ${size}`}
			role={live ? "img" : undefined}
			aria-label={t("{n} directions: {list}", { n: angles.length, list: angles.map(angleName).join(", ") })}
			className={cn("shrink-0 select-none", live && "cursor-crosshair")}
			onMouseMove={live ? (e) => setHover(angleAt(e)) : undefined}
			onMouseLeave={() => setHover(null)}
			onClick={
				live
					? (e) => {
							const a = angleAt(e);
							const hit = near(a);
							if (hit !== undefined) onRemove?.(hit);
							else onAdd?.(a);
						}
					: undefined
			}
		>
			<circle cx={c} cy={c} r={r} fill="rgb(0 0 0 / 0.35)" stroke="#3b3e47" />
			{[0, 90, 180, 270].map((a) => {
				const [x1, y1] = pos(a, r - 4, c);
				const [x2, y2] = pos(a, r + 2, c);
				return <line key={a} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#4a4d57" />;
			})}
			{/* Character spot: down is the front */}
			<circle cx={c} cy={c} r={size * 0.09} fill="#34363e" />
			<path d={`M${c - 4} ${c + size * 0.09 + 3} L${c + 4} ${c + size * 0.09 + 3} L${c} ${c + size * 0.09 + 8} Z`} fill="#4a4d57" />
			{angles.map((a) => {
				const [x, y] = pos(a, r, c);
				const [lx, ly] = pos(a, size * 0.09 + 2, c);
				return (
					<g key={a}>
						<line x1={lx} y1={ly} x2={x} y2={y} stroke="var(--color-primary)" strokeOpacity={0.35} />
						<circle cx={x} cy={y} r={size > 90 ? 5 : 3.5} fill="var(--color-primary)" stroke="#16171b" strokeWidth={1.5}>
							<title>{angleName(a)}</title>
						</circle>
					</g>
				);
			})}
			{live && hover !== null ? (
				(() => {
					const hit = near(hover);
					const [x, y] = pos(hit ?? hover, r, c);
					return hit !== undefined ? <circle cx={x} cy={y} r={7} fill="none" stroke="#ff7d66" strokeWidth={1.5} /> : <circle cx={x} cy={y} r={5} fill="none" stroke="var(--color-primary)" strokeDasharray="2 2" />;
				})()
			) : null}
		</svg>
	);
};

const COUNTS = [1, 2, 4, 8, 16];
const Summary: FC<{ angles: number[] }> = ({ angles }) => (
	<span className="text-muted-foreground text-[12.5px] leading-snug">
		{t("{n} directions", { n: angles.length })}
		{angles.length > 1 ? ` · ${t("Spacing {deg}°", { deg: +minGap(angles).toFixed(1) })}` : ""}
		{angles.length <= 8 ? <span className="block">{angles.map(angleName).join(" · ")}</span> : null}
	</span>
);

export const DirField: FC<{ angles: number[]; disabled?: boolean; onChange: (a: number[]) => void; variant: string }> = ({ angles, disabled, onChange, variant }) => {
	const set = (a: number[]) => a.length && onChange(sorted(a));
	if (variant === "B")
		return (
			<div className="flex items-start gap-3">
				<Dial angles={angles} size={124} disabled={disabled} onAdd={(a) => set([...angles, a])} onRemove={(a) => angles.length > 1 && set(angles.filter((x) => x !== a))} />
				<div className="flex min-w-0 flex-col gap-2">
					<div className="flex flex-wrap gap-1">
						{[4, 8, 16].map((n) => (
							<Pill key={n} on={sameSet(angles, evenAngles(n))} disabled={disabled} onClick={() => set(evenAngles(n))}>
								{n}
							</Pill>
						))}
					</div>
					<Summary angles={angles} />
				</div>
			</div>
		);
	if (variant === "C") return <AngleText angles={angles} disabled={disabled} onChange={set} />;
	// A: count + offset start by half a step
	const n = angles.length;
	const offset = sameSet(angles, evenAngles(n, 0)) ? 0 : sameSet(angles, evenAngles(n, 180 / n)) ? 180 / n : null;
	return (
		<div className="flex items-start gap-3">
			<Dial angles={angles} size={64} />
			<div className="flex min-w-0 flex-col gap-2">
				<div className="flex flex-wrap items-center gap-1">
					{COUNTS.map((k) => (
						<Pill key={k} on={n === k && offset !== null} disabled={disabled} onClick={() => set(evenAngles(k, offset ? 180 / k : 0))}>
							{k}
						</Pill>
					))}
					<span className="text-muted-foreground mx-1 text-[12px]">{t("Custom")}</span>
					<NumBox value={n} min={1} max={72} disabled={disabled} onChange={(k) => set(evenAngles(k, offset ? 180 / k : 0))} label={t("Number of directions")} />
				</div>
				<label className={cn("flex items-center gap-1.5 text-[12.5px]", disabled && "opacity-50")}>
					<input type="checkbox" className="accent-primary" checked={!!offset} disabled={disabled || n < 2} onChange={(e) => set(evenAngles(n, e.target.checked ? 180 / n : 0))} />
					{t("Start half a step from the front (example: 4 directions → 4 diagonals)")}
				</label>
				<Summary angles={angles} />
			</div>
		</div>
	);
};

const AngleText: FC<{ angles: number[]; disabled?: boolean; onChange: (a: number[]) => void }> = ({ angles, disabled, onChange }) => {
	const [text, setText] = useState(angles.join(", "));
	const [err, setErr] = useState("");
	useEffect(() => setText(angles.join(", ")), [angles]);
	const commit = () => {
		const parts = text.split(/[\s,]+/).filter(Boolean);
		const nums = parts.map(Number);
		if (!parts.length) return setErr(t("Enter at least one angle."));
		const bad = parts.find((_, i) => !Number.isFinite(nums[i]!));
		if (bad) return setErr(t("\"{bad}\" is not a number.", { bad }));
		setErr("");
		onChange(nums);
	};
	return (
		<div className="flex items-start gap-3">
			<Dial angles={angles} size={64} />
			<div className="flex min-w-0 flex-1 flex-col gap-1.5">
				<input
					value={text}
					disabled={disabled}
					spellCheck={false}
					aria-label={t("Direction angles (degrees, separated by commas)")}
					onChange={(e) => setText(e.target.value)}
					onBlur={commit}
					onKeyDown={(e) => e.key === "Enter" && commit()}
					className="border-input bg-well focus:border-primary/70 h-8 w-full rounded-md border px-2 font-mono text-[12.5px] outline-none"
				/>
				{err ? (
					<span className="flex items-center gap-1 text-[12.5px] text-[#ff9a87]">
						<XIcon className="size-3" />
						{err}
					</span>
				) : (
					<span className="text-muted-foreground text-[12.5px]">{t("Degrees, separated by commas. 0 = front, 90 = left, 180 = back, 270 = right.")}</span>
				)}
				<Summary angles={angles} />
			</div>
		</div>
	);
};

// ---------- View angle (elevation) ----------
// 0° = pure side (side-scroller), 90° = straight down (top-down), negative looks up from below (-90° = straight up). Used for image generation and voxel rendering
// Box seen from that angle: top (or bottom) face height follows |sin|, front face height follows cos
const ViewBox: FC<{ elev: number; on: boolean }> = ({ elev, on }) => {
	const r = (elev * Math.PI) / 180;
	const cap = 14 * Math.abs(Math.sin(r));
	const front = 20 * Math.cos(r);
	const y0 = 20 - (cap + front) / 2;
	const capFill = on ? (elev >= 0 ? "#7ab2ff" : "#1b4f99") : elev >= 0 ? "#5b5f6b" : "#2a2c33";
	const frontFill = on ? "#2d7ff0" : "#3b3e47";
	return (
		<svg width={36} height={40} viewBox="0 0 36 40" aria-hidden="true" className="shrink-0">
			{elev >= 0 ? (
				<>
					<rect x={6} y={y0} width={24} height={Math.max(cap, 0.8)} fill={capFill} />
					<rect x={6} y={y0 + cap} width={24} height={Math.max(front, 0.8)} fill={frontFill} />
				</>
			) : (
				<>
					<rect x={6} y={y0} width={24} height={Math.max(front, 0.8)} fill={frontFill} />
					<rect x={6} y={y0 + front} width={24} height={Math.max(cap, 0.8)} fill={capFill} />
				</>
			)}
		</svg>
	);
};
// compact: in narrow spots (pipeline), drop the view diagram and give width to the slider and tick labels
export const ViewField: FC<{ value: number; disabled?: boolean; compact?: boolean; onChange: (v: number) => void }> = ({ value, disabled, compact, onChange }) => (
	<div className={cn("flex items-center gap-3", disabled && "opacity-60")}>
		{compact ? null : (
			<div className="grid size-12 shrink-0 place-items-center rounded-md bg-black/35">
				<ViewBox elev={value} on />
			</div>
		)}
		<div className="flex min-w-0 flex-1 flex-col gap-1">
			<div className="flex items-baseline gap-2">
				<b className="text-[13px] font-semibold">{viewName(value)}</b>
				<span className="text-muted-foreground ms-auto font-mono text-[12.5px] tabular-nums">{value}°</span>
			</div>
			<input type="range" min={-90} max={90} step={1} value={value} disabled={disabled} aria-label={t("View angle (-90° below · 0° side · 90° above)")} aria-valuetext={`${value}° ${viewName(value)}`} onChange={(e) => onChange(Number(e.target.value))} className="accent-primary w-full" />
		</div>
	</div>
);
export const viewName = (e: number) => (Math.abs(e) <= 5 ? t("Side view") : e >= 80 ? t("Top-down") : e <= -80 ? t("From below") : e >= 20 && e <= 45 ? t("Quarter view {e}°", { e }) : e > 0 ? t("Looking down {e}°", { e }) : t("Looking up {e}°", { e: -e }));
