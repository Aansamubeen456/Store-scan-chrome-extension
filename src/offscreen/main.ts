// The offscreen document (docs/DESIGN.md §10.5, D65): there only while a screenshot is taken at the
// window's full width, to run the screenshot worker and hold the files it makes until Chrome has them.
import { serveShotWorkers } from '../platform/far-worker';

serveShotWorkers(
  () =>
    new Worker(new URL('../workers/shot.worker.ts', import.meta.url), {
      type: 'module',
      name: 'storescan-shot',
    }),
);
