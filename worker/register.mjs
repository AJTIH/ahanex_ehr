// Preload for the HR worker: `node --import ./worker/register.mjs <script>`.
// Registers the module hook in loader.mjs so application services (which use the "@/" alias,
// "server-only" and next/headers) can be imported by a plain Node process. No app code is changed.
import { register } from "node:module";

register("./loader.mjs", import.meta.url);
