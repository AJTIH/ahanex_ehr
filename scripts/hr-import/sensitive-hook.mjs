// Side-effect import: registers the module-resolution hook of the HR worker (worker/loader.mjs) so the sensitive import scripts can reuse the
// app's profile-crypto and validation modules ("@/" alias, "server-only"). Import this FIRST, then load everything else with a dynamic import().
import { register } from "node:module";

register("../../worker/loader.mjs", import.meta.url);
