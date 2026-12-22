// 打包網頁示範用的 demo.js（不依賴 Obsidian）
import esbuild from "esbuild";
await esbuild.build({ entryPoints: ["src/demo.ts"], bundle: true, format: "iife", target: "es2020", minify: true, outfile: "demo/rhythm-demo.js" });
