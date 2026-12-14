import { cn } from "cn";
import { ArrowUpIcon, CircleAlertIcon, HistoryIcon, Loader2Icon, MapPinIcon, SparklesIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FC } from "react";
import { useHost } from "./ctx";
import type { Entry, Stage } from "./host";
import { t } from "./i18n";

// The request bar replaces the chat. Settings are changed in the stage settings on the right; only what needs words goes here:
// the description at the start, and fixes to what is on screen (with marks). The agent's answer shows once above the bar;
// earlier requests and answers are in the History tab.

// Typed by the user, answered by the agent, or a failure. Button presses and pipeline notices are not part of the conversation
export const isTalk = (e: Entry) => !e.auto && (e.who === "user" || e.who === "agent" || (e.who === "system" && !!e.error));
// Agent replies are markdown; the bar and history show them as plain text
export const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/^#+\s*/gm, "").trim();

const JOB_NAME: Record<Stage, string> = { image: "Drawing image candidates", model: "Making the 3D model", motion: "Making the animations", sheet: "Making the sprite" };
// Answers the user closed, per file (kept while the app runs)
const closed = new Map<number, number>();

export const RequestBar: FC = () => {
	const { host, snap } = useHost();
	const d = snap.doc;
	const [text, setText] = useState(snap.draft);
	const box = useRef<HTMLTextAreaElement>(null);
	const [, bump] = useState(0);
	// The draft also changes from the app (e.g. cleared after sending): follow it when it differs
	useEffect(() => {
		if (snap.draft !== text && document.activeElement !== box.current) setText(snap.draft);
	}, [snap.draft]);
	// Grow with the text up to 6 lines
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, 6 * 22 + 14)}px`;
	}, [text]);
	// On the start screen the form takes the words; the bar only shows progress and answers (e.g. a palette being made)
	const start = !(d.created || d.cands.length || d.voxel || d.hasVersion);
	const canSend = text.trim().length > 0 || ((snap.hasVersion || d.phase === "sprite") && snap.marks.length > 0);
	const send = () => {
		if (!canSend || snap.job) return;
		host.send(text);
		setText("");
	};
	// The latest answer, unless the user has spoken since or closed it
	const last = [...snap.thread].reverse().find(isTalk);
	const answer = last && last.who !== "user" && (closed.get(snap.id) ?? 0) < last.id ? last : null;
	return (
		<div className={cn("chat-root req-bar text-foreground text-[13px] leading-normal", start && "req-start", start && !snap.job && !answer && "hidden")}>
			{snap.job ? (
				<JobLine />
			) : answer ? (
				<div role="status" className={cn("mb-1.5 flex items-start gap-2 rounded-md border px-3 py-2", answer.error ? "border-destructive/40 bg-destructive/10" : "border-input bg-[#25272d]")}>
					{answer.error ? <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-[#ff8a85]" /> : <SparklesIcon className="text-work-text mt-0.5 size-4 shrink-0" />}
					<p className={cn("selectable line-clamp-4 min-w-0 flex-1 break-words whitespace-pre-wrap", answer.error && "text-[#ff8a85]")}>{plain(answer.text ?? "")}</p>
					<button type="button" title={t("Show in history")} aria-label={t("Show in history")} onClick={() => host.showHistory()} className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded hover:bg-white/8">
						<HistoryIcon className="size-3.5" />
					</button>
					<button type="button" title={t("Close")} aria-label={t("Close")} onClick={() => (closed.set(snap.id, answer.id), bump((x) => x + 1))} className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded hover:bg-white/8">
						<XIcon className="size-3.5" />
					</button>
				</div>
			) : null}
			{start ? null : (
			<div className="border-input focus-within:border-primary/70 bg-well flex flex-col gap-1.5 rounded-md border p-1.5 shadow-[inset_0_1px_0_rgb(0_0_0/0.5)] transition-[border-color]">
				{snap.marks.length ? (
					<div className="flex flex-wrap items-center gap-1 px-0.5 pt-0.5">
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
				<div className="flex items-end gap-1.5">
					{start ? null : (
						<button
							type="button"
							aria-pressed={snap.markOn}
							disabled={!!snap.job}
							title={`${t("Mark")} (M)`}
							aria-label={t("Mark")}
							onClick={() => host.toggleMark()}
							className={cn("grid size-[30px] shrink-0 place-items-center rounded-md transition-colors disabled:opacity-35", snap.markOn ? "bg-pin/15 text-pin" : "text-muted-foreground enabled:hover:text-foreground enabled:hover:bg-white/8")}
						>
							<MapPinIcon className="size-4" />
						</button>
					)}
					{start ? null : <span className="bg-primary/15 text-accent-foreground mb-[3px] block h-6 max-w-40 shrink-0 truncate rounded-full px-2 text-[12.5px] leading-6" title={t("Request target")}>{snap.doc.nodeName}</span>}
					<textarea
						ref={box}
						id="composer-text"
						rows={1}
						value={text}
						placeholder={snap.placeholder}
						aria-label={t("Request to the agent")}
						onChange={(e) => (setText(e.target.value), host.setDraft(e.target.value))}
						onKeyDown={(e) => {
							// Enter sends, Shift+Enter adds a line. Not while an IME is composing (Korean, Japanese…)
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send());
						}}
						className="placeholder:text-muted-foreground/70 min-h-[30px] w-full px-1.5 py-[4px] text-[14px] leading-[22px]"
					/>
					{snap.job ? (
						<button type="button" onClick={() => host.cancel()} disabled={!snap.job.cancellable} className="border-input text-foreground flex h-[30px] shrink-0 items-center gap-1.5 rounded border bg-[#2b2d34] px-3 text-[13px] font-semibold whitespace-nowrap hover:bg-[#343741] disabled:opacity-35">
							<SquareIcon className="size-2.5 fill-current" />
							{t("Stop")}
						</button>
					) : (
						<button
							type="button"
							disabled={!canSend}
							title={t("Send (Enter)")}
							onClick={send}
							className="bg-primary text-primary-foreground flex h-[30px] shrink-0 items-center gap-1 rounded ps-2.5 pe-3 text-[13px] font-semibold whitespace-nowrap shadow-sm transition-colors hover:bg-[#4590f5] disabled:opacity-35"
						>
							<ArrowUpIcon className="size-3.5" />
							{t("Send")}
						</button>
					)}
				</div>
			</div>
			)}
		</div>
	);
};

// While the agent works: what it is doing, the current step and the time so far
const JobLine: FC = () => {
	const { snap } = useHost();
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	const job = snap.job!;
	const sec = Math.max(0, Math.round((now - job.started) / 1000));
	const last = job.steps.at(-1)?.label;
	return (
		<div role="status" className="border-work/50 bg-work-soft mb-1.5 flex items-center gap-2 rounded-md border px-3 py-2">
			<Loader2Icon className="text-work-text size-4 shrink-0 animate-spin" />
			<b className="text-work-text shrink-0 text-[13px] font-semibold">{t(snap.doc.jobStage ? JOB_NAME[snap.doc.jobStage] : "Working")}</b>
			<span className="text-muted-foreground min-w-0 flex-1 truncate">{last ?? t("Starting")}</span>
			<span className="text-muted-foreground shrink-0 font-mono text-[12px]">{t("{s} s", { s: sec })}</span>
		</div>
	);
};
