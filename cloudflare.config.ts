import { bindings, defineConfig, exports } from "@cloudflare/config/public";

export default defineConfig({
  worker: {
    name: "pmocw",
    compatibilityDate: "2026-12-10",
    entrypoint: "./src/index.ts",
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    exports: {
      ProjectSchedulerDO: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      PROJECT_DO: bindings.durableObject({
        worker: "pmocw",
        exportName: "ProjectSchedulerDO",
      }),
      DB: bindings.d1({
        name: "pm-metadata",
        id: "local-dev-id",
      }),
      BLUEPRINTS: bindings.r2({
        name: "pm-blueprints",
      }),
      JWT_SECRET: bindings.secret(),
    },
  },
});
