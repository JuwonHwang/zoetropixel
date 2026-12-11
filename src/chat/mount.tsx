import "../index.css";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useMemo, useSyncExternalStore, type FC } from "react";
import { createRoot } from "react-dom/client";
import { RequestBar } from "./request-bar";
import { ExportDialog, Inspector } from "./panels";
import { HostContext } from "./ctx";
import { getLang, onLang } from "./i18n";
import type { Host, Snapshot } from "./host";

const DocBar: FC<{ host: Host; snap: Snapshot; lang: string }> = ({ host, snap, lang }) => {
	// A lang change also creates a new context value, so every useHost consumer re-renders
	const ctx = useMemo(() => ({ host, snap, lang }), [host, snap, lang]);
	return (
		<HostContext.Provider value={ctx}>
			<RequestBar />
		</HostContext.Provider>
	);
};

const App: FC<{ host: Host }> = ({ host }) => {
	const snap = useSyncExternalStore(host.subscribe, host.get);
	// Re-render text on a language change even before host emits a new state
	const lang = useSyncExternalStore(onLang, getLang);
	return snap ? <DocBar key={snap.id} host={host} snap={snap} lang={lang} /> : null;
};

// Called by app/main.js: mounts the request bar into el
export function mount(el: HTMLElement, host: Host) {
	createRoot(el).render(<App host={host} />);
}

// Inspector: renders the current stage's panels from the same host state as the chat
const InspectorApp: FC<{ host: Host }> = ({ host }) => {
	const snap = useSyncExternalStore(host.subscribe, host.get);
	const lang = useSyncExternalStore(onLang, getLang);
	const ctx = useMemo(() => (snap ? { host, snap, lang } : null), [host, snap, lang]);
	if (!ctx) return null;
	return (
		<TooltipProvider delayDuration={300}>
			<HostContext.Provider value={ctx}>
				<div className="chat-root text-foreground text-[13px] leading-normal">
					<Inspector key={snap!.id} />
				</div>
				<ExportDialog />
			</HostContext.Provider>
		</TooltipProvider>
	);
};
export function mountInspector(el: HTMLElement, host: Host) {
	createRoot(el).render(<InspectorApp host={host} />);
}
