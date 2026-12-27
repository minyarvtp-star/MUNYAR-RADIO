import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({plugins:[react()],build:{target:"es2022",rollupOptions:{input:{main:"index.html",admin:"admin.html"}}},server:{proxy:{"/api":"http://localhost:8787","/signal":{target:"ws://localhost:8787",ws:true}}}});