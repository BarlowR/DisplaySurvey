import { defineConfig } from 'astro/config';

/* The entire app lives in public/ as plain static assets — deliberately
   outside the build pipeline, so the pages keep working when opened
   directly via file:// and the shared core stays require()-able from the
   Node tooling (build-scenarios.js, generate-fixture.js). The viewer is
   public/index.html and serves at the site root; there are no src/pages.
   Astro provides the dev server and the deployable build.

   The dev server resolves "/" through src/pages routing and 404s instead
   of falling back to public/index.html (build/preview/static hosts all do
   the index rewrite themselves). The plugin below closes that dev-only
   gap. */
export default defineConfig({
  vite: {
    plugins: [{
      name: 'serve-public-index-at-root',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === '/' || req.url.startsWith('/?')) req.url = '/index.html';
          next();
        });
      }
    }]
  }
});
