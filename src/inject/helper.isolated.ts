// Built as inject/helper.isolated.js (vite.inject.config.ts), which puts the build's own mark in place
// of this one: a helper of another build is told apart by it (D33).
import { startHelper } from './helper';

export default startHelper('%STORESCAN_BUILD%');
