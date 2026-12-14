// Document state and actions passed in by app/main.js
export type Mark = { label: string };
export type Step = { t: number; label: string };
export type Stage = "image" | "voxel" | "anim";
export type RedoKind = "refit" | "sprite" | "cands";
export type PipeStep = "anim" | "frames" | "view" | "dirs" | "cell" | "render" | "shade";
export type PanelKind = "setup" | "palette" | "view" | "size" | "cands" | "voxel" | "sprite" | "anim" | "export";
export type Dir = "s" | "sw" | "w" | "nw" | "n" | "ne" | "e" | "se";
export type Entry = {
	id: number;
	at: number;
	who: "user" | "agent" | "system" | "panel";
	via?: string | null;
	text?: string;
	marks?: Mark[];
	stage?: Stage | null;
	version?: number;
	cost?: number;
	log?: Step[];
	error?: boolean;
	panel?: PanelKind;
	// Made by a button or a pipeline step, not typed: kept in the log but not shown in the chat
	auto?: boolean;
};
export type Palette = { id: string; name: string; colors: string[]; builtin?: boolean; origin?: string };
export type PaletteDraft = { name: string; colors: string[] };
// One finding of the engine's check of a model or a clip
export type Diag = { level: "error" | "warning"; code: string; section: string; message: string };
export type CheckState = "checked" | "edited" | "missing";
export type Method = "engine" | "voxel" | "mesh";
export type PlanKey = "palette" | "elev" | "height" | "method" | "angles" | "anims";
export type DocVM = {
	created: boolean;
	// Selected node of the pipeline board: prompt · style · cands · model · anim:<id> · anims (add a motion) · sheet
	node: string;
	nodeName: string;
	focus: string | null; // the node opened over the whole board
	setupStep: "palette" | "view" | "size" | null;
	brief: string;
	refs: { key: string; url: string }[]; // reference images that go with the prompt
	mine: number[]; // candidates that are the user's own images
	plan: { quotes: string[] } | null; // the agent's plan from the prompt, once made
	src: Partial<Record<PlanKey, "plan" | "user">>; // where each planned setting came from
	promptAction: "plan" | "cands" | null; // what the prompt's main button does now
	has3d: boolean;
	engine: { agent: string; image: string; agentDefault: string; imageDefault: string; agentOverride: string | null; imageOverride: string | null; agents: Record<string, string>; images: Record<string, string> };
	phase: "pick" | "voxel" | "sprite" | null;
	elev: number;
	viewPreset: "side" | "quarter" | "top" | "custom";
	sideTurn: number | null; // side preset: the left/right pair the directions match (null: other directions)
	hasVersion: boolean;
	palette: { id?: string; name: string; colors: string[] } | null;
	suggest: number | null;
	angles: number[];
	height: number;
	// Fixed frame size, or null = auto (fits the poses). frameSize: the current version's frame
	cell: { w: number; h: number } | null;
	frameSize: { w: number; h: number } | null;
	// 3D method: the engine's asset (shapes on bones), a model made of cells, or one made of shapes
	method: Method;
	isEngine: boolean;
	// Engine projects: the state and the check findings of the model and of each clip, and what is not handed to the engine yet
	eng: null | { model: CheckState; modelReport: Diag[]; clips: Record<string, { state: CheckState; sec: number; loop: boolean; report: Diag[] }>; pending: { asset: boolean; settings: boolean } };
	// Requested loop setting per motion (null or absent: the agent decides)
	loops: Record<string, boolean | null>;
	dirs: number;
	anims: string[];
	animNames: Record<string, string>;
	animDescs: Record<string, string>;
	frames: { fps: number | null; per: Record<string, { sec?: number; fps?: number }>; base: Record<string, { frames: number; fps: number }> };
	dirNames: Record<Dir, string>;
	stage: Stage;
	jobStage: Stage | null;
	cands: { i: number; url: string }[];
	generating: boolean;
	candSlots: number[];
	refit: boolean;
	redo: RedoKind[];
	pipe: { steps: Record<PipeStep, boolean>; other: boolean; pending: boolean; next: number; shading: "none" | "baked" | "live"; missing: string[]; inModel: string[] };
	renderer: string;
	rendererName: string;
	reached: PanelKind[];
	concept: number | null;
	sel: number | null;
	why: string;
	voxel: boolean;
	turn: Dir;
	versions: { n: number; note: string }[];
	current: number | null;
	shown: { n: number; src: string; len: number; ms: number; anims: string[] } | null;
	prev: number | null;
	view: { anim: string; dir: Dir; all: boolean; compare: boolean; playing: boolean };
	ex: { names: string[]; engine: string; fmt: string; albedo: boolean; normal: boolean; maps: boolean; ver: number; anims: string[]; dirNames: string[]; skipped: number; name: string; dir: string | null; busy: boolean; ext: string; warn: boolean; summary: string; done: string | null } | null;
};
export type Snapshot = {
	id: number;
	thread: Entry[];
	job: { started: number; steps: Step[]; cancellable: boolean; plan: { id: string; name: string; state: "done" | "run" | "wait" }[] | null } | null;
	marks: Mark[];
	target: Stage | null;
	draft: string;
	hasVersion: boolean;
	current: number | null;
	placeholder: string;
	markOn: boolean; // the mark tool is on: clicking the canvas adds a mark
	library: Palette[];
	doc: DocVM;
};
export type Host = {
	subscribe(fn: () => void): () => void;
	get(): Snapshot | null;
	send(text: string): void;
	cancel(): void;
	toggleMark(): void;
	selectNode(id: string): void;
	view(version: number): void;
	removeMark(i: number): void;
	clearMarks(): void;
	setTarget(t: Stage | null): void;
	setDraft(text: string): void;
	showHistory(): void;
	// Tool panels
	set(key: "style" | "elev" | "height" | "dirs" | "angles" | "cell" | "method", value: string | number | number[] | { w: number; h: number } | null): void;
	setStill(): void;
	pipeRun(): void;
	pipeRevert(): void;
	setTiming(anim: string | null, key: "sec" | "fps" | "frames", v: number | null): void;
	setLoop(anim: string, v: boolean | null): void;
	// Opens the engine studio on this project's asset, with that clip selected
	openStudio(clip?: string | null): void;
	setViewPreset(k: "side" | "quarter" | "top" | "custom", turn?: number): void;
	makeSprite(): void;
	toggleAnim(anim: string): void;
	addAnim(name: string, desc: string): void;
	suggestAnims(): void;
	create(): void;
	setBrief(text: string): void;
	suggestBrief(): void;
	makePalette(text: string): void;
	setEngine(kind: "agent" | "engine", value: string | null): void;
	toggleAngle(a: number): void;
	pickCand(i: number): void;
	chooseCand(i: number): void;
	plan(): void;
	drawCands(): void;
	runPrompt(): void;
	addOwnImage(): void;
	addRefs(): void;
	removeRef(key: string): void;
	approveVoxel(): void;
	redo(what: RedoKind): void;
	openExport(): void;
	inspectorPart(part: "renderer" | "shading" | "voxedit"): HTMLElement;
	setTurn(dir: Dir): void;
	exSet(key: "fmt" | "ver" | "dirs" | "name" | "engine" | "albedo" | "normal", value: string | number | boolean): void;
	exToggleAnim(anim: string): void;
	exPickDir(): void;
	exClose(): void;
	exRun(): void;
	// Palette
	usePalette(p: { id?: string; name: string; colors: string[] } | null): void;
	savePalette(p: { id?: string; name: string; colors: string[] }): Palette;
	deletePalette(id: string): void;
	paletteFromFile(n: number, path?: string): Promise<PaletteDraft | null>;
	importPalette(path?: string): Promise<PaletteDraft | null>;
	paletteFromImage(n: number, path?: string): Promise<PaletteDraft | null>;
	parseHex(text: string): string[];
	exportPalette(p: PaletteDraft): void;
};
export const STAGE_NAME: Record<Stage, string> = { image: "Image", voxel: "Voxel", anim: "Animation" };
