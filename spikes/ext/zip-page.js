// Spike 16 — throwaway code (docs/spikes.md). The same zip.js job as the worker, on a page, where
// Chrome reports the JavaScript heap. The archive itself is dropped.
import { build } from './zip-job.js';

window.zipOnPage = async (job) => {
  const { file: _file, ...result } = await build(job);
  return result;
};
