import { MarkdownText } from "@/components/assistant-ui/elements/markdown-text";
import { ToolGroupContent, ToolGroupRoot, ToolGroupTrigger } from "@/components/assistant-ui/elements/tool-group.aui";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { cn } from "cn";
import { ActionBarPrimitive, AuiIf, ComposerPrimitive, groupPartByType, MessagePrimitive, ThreadPrimitive, useAui, useAuiState, type ToolCallMessagePartComponent } from "@assistant-ui/react";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, CircleSlashIcon, CopyIcon, LoaderIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useState, type FC, type PropsWithChildren } from "react";
import { useHost } from "./ctx";
import { STAGE_NAME, type Mark, type PanelKind, type Stage } from "./host";
import { getLang, t } from "./i18n";
import { PanelPart } from "./panels";

const clock = (t: number) => new Date(t).toLocaleTimeString(getLang() === "ko" ? "ko-KR" : "en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
const offset = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export const AgentThread: FC = () => (
	<ThreadPrimitive.Root className="chat-root bg-background text-foreground flex h-full min-h-0 flex-col text-[14px] leading-normal">
		<ThreadPrimitive.Viewport turnAnchor="bottom" className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-4">
			<div className="flex flex-col gap-y-6 pb-4">
				<ThreadPrimitive.Messages>{({ message }) => (message.role === "user" ? <UserMessage /> : <AgentMessage />)}</ThreadPrimitive.Messages>
			</div>
			<ThreadPrimitive.ViewportFooter className="bg-background sticky bottom-0 mt-auto pb-3">
				<ThreadPrimitive.ScrollToBottom asChild>
					<TooltipIconButton tooltip={t("Scroll to bottom")} variant="outline" className="bg-card border-input absolute -top-10 left-1/2 z-10 size-7 -translate-x-1/2 rounded-full shadow-md disabled:invisible">
						<ArrowDownIcon />
					</TooltipIconButton>
				</ThreadPrimitive.ScrollToBottom>
				<Composer />
			</ThreadPrimitive.ViewportFooter>
		</ThreadPrimitive.Viewport>
	</ThreadPrimitive.Root>
);

// ---------- User message ----------
const UserMessage: FC = () => {
	// Read the context so a language change re-renders (assistant-ui memoizes message components)
	useHost();
	const custom = useAuiState((s) => s.message.metadata.custom) as { marks: Mark[]; stage: Stage | null; version: number | null; via: string | null };
	const at = useAuiState((s) => s.message.createdAt);
	return (
		<MessagePrimitive.Root className="animate-in fade-in slide-in-from-bottom-1 flex flex-col items-end gap-1 duration-150">
			<div className="text-muted-foreground flex items-center gap-1.5 text-[12.5px]">
				{custom.via ? <span className="font-semibold" style={{ color: "var(--agent-text)" }}>{t("Connected agent")}</span> : null}
				{custom.version ? <span>{t("Viewing v{n}", { n: custom.version })}</span> : null}
				{custom.stage ? <span className="bg-well text-foreground rounded px-1.5 py-px font-semibold">{t(STAGE_NAME[custom.stage])}</span> : null}
				<time className="font-mono">{clock(at.getTime())}</time>
			</div>
			<div className="selectable bg-accent text-foreground max-w-[88%] rounded-lg rounded-tr-sm border border-[#3b3e47] px-3 py-2 break-words whitespace-pre-wrap">
				<MessagePrimitive.Parts />
				{custom.marks.length ? (
					<ol className="mt-1.5 flex flex-col gap-1">
						{custom.marks.map((m, i) => (
							<li key={i} className="text-muted-foreground flex items-center gap-1.5 text-[13px]">
								<span className="bg-pin grid size-4 shrink-0 place-items-center rounded-full font-mono text-[11px] font-bold text-white">{i + 1}</span>
								<span className="truncate">{m.label}</span>
							</li>
						))}
					</ol>
				) : null}
			</div>
		</MessagePrimitive.Root>
	);
};

// ---------- Agent ----------
const groupBy = groupPartByType({ "tool-call": ["group-tool"] });

const AgentMessage: FC = () => {
	useHost();
	const custom = useAuiState((s) => s.message.metadata.custom) as { cost: number; running: boolean };
	const at = useAuiState((s) => s.message.createdAt);
	return (
		<MessagePrimitive.Root className="animate-in fade-in slide-in-from-bottom-1 group/msg flex flex-col gap-1.5 duration-150">
			<div className="text-muted-foreground flex items-center gap-2 text-[12.5px]">
				<span className="bg-work grid h-4 place-items-center rounded-[4px] px-1 text-[10.5px] font-bold text-[#2a1700]">AI</span>
				<b className="text-foreground font-semibold">{t("Agent")}</b>
				{custom.cost ? <span className="font-mono">${custom.cost.toFixed(2)}</span> : null}
				<span className="grow" />
				{custom.running ? null : <time className="font-mono">{clock(at.getTime())}</time>}
			</div>
			<div className="flex min-w-0 flex-col gap-2.5 ps-7">
				<MessagePrimitive.GroupedParts groupBy={groupBy}>
					{({ part, children }) => {
						switch (part.type) {
							case "group-tool":
								return <StepGroup running={part.status.type === "running"} count={part.indices.length}>{children}</StepGroup>;
							case "tool-call":
								return <StepRow {...part} />;
							case "data":
								if (part.name === "panel") return <PanelPart {...(part.data as { kind: PanelKind; latest: boolean })} />;
								return part.name === "event" ? <EventLine {...(part.data as EventData)} /> : null;
							case "text":
								return (
									<div className="selectable leading-relaxed break-words [&_p]:my-0">
										<MarkdownText />
									</div>
								);
							default:
								return null;
						}
					}}
				</MessagePrimitive.GroupedParts>
				<ActionBarPrimitive.Root hideWhenRunning autohide="not-last" className="text-muted-foreground -ms-1 flex gap-1">
					<ActionBarPrimitive.Copy asChild>
						<TooltipIconButton tooltip={t("Copy")}>
							<AuiIf condition={(s) => s.message.isCopied}>
								<CheckIcon />
							</AuiIf>
							<AuiIf condition={(s) => !s.message.isCopied}>
								<CopyIcon />
							</AuiIf>
						</TooltipIconButton>
					</ActionBarPrimitive.Copy>
				</ActionBarPrimitive.Root>
			</div>
		</MessagePrimitive.Root>
	);
};

// Work steps stay collapsed; while running, expand to show the current step
const StepGroup: FC<PropsWithChildren<{ running: boolean; count: number }>> = ({ running, count, children }) => {
	const { snap } = useHost();
	const [open, setOpen] = useState(running);
	useEffect(() => setOpen(running), [running]);
	const steps = snap.job?.steps;
	const label = running ? t("Working · {step}", { step: steps?.at(-1)?.label ?? t("Starting") }) : t("Work log · {n} steps", { n: count });
	return (
		<ToolGroupRoot variant="ghost" open={open} onOpenChange={setOpen}>
			<ToolGroupTrigger
				count={count}
				label={
					<span className={cn("flex items-center gap-1.5 text-[13px] font-medium", running ? "text-work-text" : "text-muted-foreground")}>
						{running ? <LoaderIcon className="text-work size-3 animate-spin" /> : null}
						{label}
					</span>
				}
			/>
			<ToolGroupContent>
				<ol className="border-border ms-1.5 flex flex-col gap-0.5 border-s py-1 ps-3">{children}</ol>
			</ToolGroupContent>
		</ToolGroupRoot>
	);
};

const StepRow: ToolCallMessagePartComponent = ({ args, result }) => {
	const { label, t, t0 } = args as { label: string; t: number; t0: number };
	const state = result === undefined ? "running" : result === "stopped" ? "stopped" : "done";
	return (
		<li className="flex items-center gap-2 py-0.5 text-[13px]">
			{state === "running" ? (
				<LoaderIcon className="text-work size-3 shrink-0 animate-spin" />
			) : state === "stopped" ? (
				<CircleSlashIcon className="text-destructive size-3 shrink-0" />
			) : (
				<CheckIcon className="text-ok size-3 shrink-0" />
			)}
			<span className={cn("min-w-0 flex-1 truncate", state === "running" ? "text-work-text font-semibold" : "text-muted-foreground")}>{label}</span>
			<span className="text-muted-foreground/70 font-mono text-[11.5px]">{offset(t - t0)}</span>
		</li>
	);
};

type EventData = { text: string; version: number | null; at: number; error: boolean };
const EventLine: FC<EventData> = ({ text, version, at, error }) => {
	const { host } = useHost();
	return (
		<div className={cn("flex items-start gap-2 rounded-md px-2 py-1.5 text-[13px]", error ? "bg-destructive/10 text-[#ff8a85]" : "text-muted-foreground px-0")}>
			<p className="selectable min-w-0 flex-1">{text}</p>
			{version ? (
				<button type="button" className="text-accent-foreground shrink-0 font-semibold hover:underline" onClick={() => host.view(version)}>
					{t("View v{n}", { n: version })}
				</button>
			) : null}
			<time className="text-muted-foreground/70 shrink-0 font-mono text-[11.5px]">{clock(at)}</time>
		</div>
	);
};

// ---------- Composer ----------
const TARGETS: [Stage | null, string][] = [
	[null, "Auto"],
	["image", "Image"],
	["voxel", "Voxel"],
	["anim", "Animation"],
];

const Composer: FC = () => {
	const { host, snap } = useHost();
	const text = useAuiState((s) => s.composer.text);
	const running = useAuiState((s) => s.thread.isRunning);
	const aui = useAui();
	// Switching tabs remounts this component, so restore the draft from document state
	useEffect(() => {
		if (snap.draft) aui.composer().setText(snap.draft);
	}, []);
	useEffect(() => {
		host.setDraft(text);
	}, [host, text]);
	const send = () => {
		host.send(text);
		aui.composer().setText("");
	};
	const canSend = text.trim().length > 0 || (snap.hasVersion && snap.marks.length > 0);
	return (
		<>
		{snap.thread.length ? null : (
			<div className="mb-2 flex flex-wrap gap-1">
				{snap.examples.map((ex) => (
					<button key={ex} type="button" onClick={() => host.send(ex)} className="border-input text-muted-foreground hover:text-foreground h-7 rounded-full border px-3 text-[13px] transition-colors hover:bg-white/5">
						{ex}
					</button>
				))}
			</div>
		)}
		<ComposerPrimitive.Root className="border-input focus-within:border-primary/70 bg-well flex flex-col gap-2 rounded-md border p-2 shadow-[inset_0_1px_0_rgb(0_0_0/0.5)] transition-[border-color]">
			{snap.marks.length ? (
				<div className="flex flex-wrap items-center gap-1">
					{snap.marks.map((m, i) => (
						<span key={i} className="border-pin/40 bg-pin/12 text-foreground flex h-6 max-w-full items-center gap-1 rounded-full border ps-1 pe-0.5 text-[13px]">
							<span className="bg-pin grid size-4 shrink-0 place-items-center rounded-full font-mono text-[11px] font-bold text-white">{i + 1}</span>
							<span className="truncate">{m.label}</span>
							<button type="button" aria-label={t("Remove mark {n}", { n: i + 1 })} className="hover:bg-pin/25 grid size-4.5 shrink-0 place-items-center rounded-full" onClick={() => host.removeMark(i)}>
								<XIcon className="size-3" />
							</button>
						</span>
					))}
					<button type="button" className="text-accent-foreground px-1 text-[13px] font-semibold hover:underline" onClick={() => host.clearMarks()}>
						{t("Clear all")}
					</button>
				</div>
			) : null}
			<ComposerPrimitive.Input
				id="composer-text"
				placeholder={snap.placeholder}
				className="placeholder:text-muted-foreground/70 max-h-48 min-h-12 w-full px-1 text-[14px] leading-6"
				rows={2}
				submitMode="ctrlEnter"
				aria-label={t("Message to the agent")}
			/>
			<div className="@container flex items-center gap-2">
				{snap.hasVersion ? (<>
				<span className="text-muted-foreground shrink-0 text-[12.5px] whitespace-nowrap @max-[300px]:hidden">{t("Stage to change")}</span>
				<div role="radiogroup" aria-label={t("Stage to change")} className="flex shrink-0 rounded bg-black/40 p-0.5">
					{TARGETS.map(([k, n]) => (
						<button
							key={n}
							type="button"
							role="radio"
							aria-checked={snap.target === k}
							onClick={() => host.setTarget(k)}
							className={cn("h-6 rounded border px-2 text-[13px] font-medium whitespace-nowrap transition-colors", snap.target === k ? "text-foreground border-input bg-[#34363e] shadow-sm" : "text-muted-foreground hover:text-foreground border-transparent")}
						>
							{t(n)}
						</button>
					))}
				</div>
				</>) : null}
				<span className="grow" />
				{running ? (
					<ComposerPrimitive.Cancel asChild>
						<button type="button" className="border-input text-foreground flex h-7 shrink-0 items-center gap-1.5 rounded border bg-[#2b2d34] px-3 whitespace-nowrap text-[13px] font-semibold hover:bg-[#343741]">
							<SquareIcon className="size-2.5 fill-current" />
							{t("Stop")}
						</button>
					</ComposerPrimitive.Cancel>
				) : (
					<button
						type="button"
						disabled={!canSend}
						title={t("Send (⌘Enter)")}
						onClick={send}
						className="bg-primary text-primary-foreground flex h-7 shrink-0 items-center gap-1 rounded whitespace-nowrap ps-2.5 pe-3 text-[13px] font-semibold shadow-sm transition-colors hover:bg-[#4590f5] disabled:opacity-35"
					>
						<ArrowUpIcon className="size-3.5" />
						{t("Send")}
					</button>
				)}
			</div>
		</ComposerPrimitive.Root>
		</>
	);
};
