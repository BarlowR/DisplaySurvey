import { defineConfig } from 'astro/config';

/* The viewer, trial page, shared core and scenario JSON live in public/ as
   plain static assets — deliberately outside the build pipeline, so they
   keep working when opened directly via file:// and stay require()-able
   from the Node tooling (build-scenarios.js, generate-fixture.js).
   Astro provides the dev server, the deployable build, and the landing
   page in src/pages/. */
export default defineConfig({});
