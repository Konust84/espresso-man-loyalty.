import { defineConfig } from "vite";
export default defineConfig({
  build:{rollupOptions:{input:{main:"index.html",guest:"guest.html"}}},
  base: process.env.GITHUB_ACTIONS
    ? `/${(process.env.GITHUB_REPOSITORY || "").split("/")[1] || "espresso-man-loyalty"}/`
    : "/"
});
