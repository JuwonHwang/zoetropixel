import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// The Tauri window loads this dev server (or dist/)
export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: { alias: { "@": path.resolve(__dirname, "src") } },
	clearScreen: false,
	// Watching the Rust build output (src-tauri/target) hits locked files and errors. docs/ holds static mockup pages: editing them must not reload the app
	server: { port: 5183, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/docs/**"] } },
	build: { outDir: "dist", target: "es2022" },
});
