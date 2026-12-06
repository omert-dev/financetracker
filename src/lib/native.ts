import { invoke } from "@tauri-apps/api/core";

/** True inside the Tauri desktop shell; false when the UI runs in a plain browser (npm run dev). */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const secrets = {
  set: (name: string, value: string) => invoke<void>("set_secret", { name, value }),
  has: (name: string) => (isTauri ? invoke<boolean>("has_secret", { name }) : Promise.resolve(false)),
  remove: (name: string) => invoke<void>("delete_secret", { name }),
};
