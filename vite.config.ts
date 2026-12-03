import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";

export default defineConfig({
  base: "./",
  plugins: [react()],
  css: { postcss: { plugins: [tailwind()] } },
  worker: { format: "es" },
  build: { target: "es2022" },
});
