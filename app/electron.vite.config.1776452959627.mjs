// electron.vite.config.ts
import { resolve } from "path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
var __electron_vite_injected_dirname = "/sessions/zealous-cool-planck/mnt/Projects/Gmail Organizer/app";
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
    root: resolve(__electron_vite_injected_dirname, "renderer"),
    resolve: {
      alias: {
        "@renderer": resolve(__electron_vite_injected_dirname, "renderer/src"),
        "@": resolve(__electron_vite_injected_dirname, "src")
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
