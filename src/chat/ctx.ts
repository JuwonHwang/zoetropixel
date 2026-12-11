import { createContext, useContext } from "react";
import type { Host, Snapshot } from "./host";

export const HostContext = createContext<{ host: Host; snap: Snapshot; lang: string }>(null!);
export const useHost = () => useContext(HostContext);
