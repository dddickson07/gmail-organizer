// electron.vite.config.ts
import { resolve } from "path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
var __electron_vite_injected_dirname = "/sessions/zealous-cool-planck/mnt/Projects/Gmail Organizer/app";
console.log("CONFIG __dirname:", __electron_vite_injected_dirname);
console.log("entry:", resolve(__electron_vite_injected_dirname, "main/index.ts"));
var electron_vite_config_default = defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      lib: {
        entry: resolve(__electron_vite_injected_dirname, "main/index.ts")
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      lib: {
        entry: resolve(__electron_vite_injected_dirname, "main/preload.ts")
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        "@renderer": resolve("renderer/src"),
        "@": resolve("src")
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__electron_vite_injected_dirname, "renderer/index.html")
        }
      }
    }
  }
});
export {
  electron_vite_config_default as default
};
