import type { ThreadMessageLike } from "@assistant-ui/react";
import type { Entry, PanelKind, Snapshot, Step } from "./host";

type Part = Exclude<ThreadMessageLike["content"], string>[number];

// Converts the chat log (user messages, notices, tool panels, agent replies, running work) into assistant-ui messages.
// Everything after a user message is grouped into one agent message, keeping notices, panels and replies in log order.
export function toMessages(s: Snapshot): ThreadMessageLike[] {
	const out: ThreadMessageLike[] = [];
	// Only the last panel of each kind is expanded
	const latest = new Map<PanelKind, number>();
	for (const e of s.thread) if (e.who === "panel" && e.panel) latest.set(e.panel, e.id);
	let run: { id: string; at: number; steps: Step[]; running: boolean; body: Part[]; cost: number; stopped: boolean } | null = null;
	const flush = () => {
		if (!run) return;
		const steps: Part[] = run.steps.map((st, i) => ({
			type: "tool-call",
			toolCallId: `${run!.id}-s${i}`,
			toolName: "step",
			args: { label: st.label, t: st.t, t0: run!.steps[0]!.t },
			...(run!.running && i === run!.steps.length - 1 ? {} : { result: run!.stopped && i === run!.steps.length - 1 ? "stopped" : "done" }),
		}));
		out.push({
			role: "assistant",
			id: run.id,
			createdAt: new Date(run.at),
			content: [...steps, ...run.body],
			status: run.running ? { type: "running" } : { type: "complete", reason: "stop" },
			metadata: { custom: { cost: run.cost, running: run.running } },
		});
		run = null;
	};
	// The agent message for a user message keeps the same id while running and after, so it isn't remounted
	let lastUser = 0;
	const open = (e: Pick<Entry, "at">) => (run ??= { id: `a${lastUser}`, at: e.at, steps: [], running: false, body: [], cost: 0, stopped: false });
	for (const e of s.thread) {
		if (e.who === "user") {
			flush();
			lastUser = e.id;
			out.push({
				role: "user",
				id: `u${e.id}`,
				createdAt: new Date(e.at),
				content: [{ type: "text", text: e.text || "" }],
				metadata: { custom: { marks: e.marks ?? [], stage: e.stage ?? null, version: e.version ?? null, via: e.via ?? null } },
			});
			continue;
		}
		const r = open(e);
		r.at = e.at;
		if (e.log) r.steps = e.log;
		if (e.who === "panel") r.body.push({ type: "data", name: "panel", data: { kind: e.panel, latest: latest.get(e.panel!) === e.id } });
		else if (e.who === "system") {
			if (e.error) r.stopped = true;
			r.body.push({ type: "data", name: "event", data: { text: e.text, version: e.version ?? null, at: e.at, error: !!e.error } });
		} else {
			r.body.push({ type: "text", text: e.text ?? "" });
			r.cost += e.cost ?? 0;
		}
	}
	if (s.job) {
		const r = open({ at: s.job.started });
		r.steps = s.job.steps;
		r.running = true;
	}
	flush();
	return out;
}
