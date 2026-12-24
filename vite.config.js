import { defineConfig } from "vite";
export default defineConfig({
  base: process.env.GITHUB_ACTIONS
    ? `/${(process.env.GITHUB_REPOSITORY || "").split("/")[1] || "espresso-man-loyalty"}/`
    : "/"
});
