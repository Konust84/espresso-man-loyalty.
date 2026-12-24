import { defineConfig } from "vite";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export default defineConfig({
 plugins:[{name:"offline-precache",closeBundle(){const walk=(dir)=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]);const files=walk("dist").filter(f=>!f.endsWith("/sw.js")).map(f=>f.slice(5).replaceAll("\\","/"));const sw="dist/sw.js";writeFileSync(sw,readFileSync(sw,"utf8").replace("/* PRECACHE */ []",JSON.stringify(files)));}}],
 build:{rollupOptions:{input:{main:"index.html",guest:"guest.html"}}},
 base: process.env.GITHUB_ACTIONS ? `/${(process.env.GITHUB_REPOSITORY || "").split("/")[1] || "espresso-man-loyalty"}/` : "/"
});
