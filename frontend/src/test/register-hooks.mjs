import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./module-hook.mjs", { parentURL: import.meta.url });
