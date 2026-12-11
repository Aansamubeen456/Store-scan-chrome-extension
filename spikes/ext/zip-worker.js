// Spike 16 — throwaway code (docs/spikes.md). Runs one zip.js job (zip-job.js) in a module worker
// under the extension's page rules, and counts any attempt to start a worker or WebAssembly.

// Count any attempt to start a worker or WebAssembly, before zip.js loads.
const attempts = { workers: [], wasm: [] };
if (typeof self.Worker === 'function') {
  const RealWorker = self.Worker;
  self.Worker = class extends RealWorker {
    constructor(url, options) {
      attempts.workers.push(String(url));
      super(url, options);
    }
  };
}
for (const name of ['compile', 'compileStreaming', 'instantiate', 'instantiateStreaming']) {
  const real = WebAssembly[name];
  WebAssembly[name] = function (...args) {
    attempts.wasm.push(name);
    return real.apply(this, args);
  };
}
for (const name of ['Module', 'Instance']) {
  const Real = WebAssembly[name];
  WebAssembly[name] = function (...args) {
    attempts.wasm.push(name);
    return new Real(...args);
  };
}

self.onmessage = async ({ data: job }) => {
  try {
    const { build } = await import('./zip-job.js');
    self.postMessage({ ...(await build(job)), attempts });
  } catch (e) {
    self.postMessage({ ok: false, error: String(e?.message ?? e), attempts });
  }
};
