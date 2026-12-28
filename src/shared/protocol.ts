// Every message between our own contexts carries this version and a `type` (docs/DESIGN.md §4.3).
// After an extension update, a message from the old build has another version and is dropped,
// never guessed at.
export const PROTOCOL_VERSION = 1;

/** The panel's ports to its helper in a page: this, then the panel's own id (docs/DESIGN.md §4.3). */
export const HELPER_PORT = 'storescan:';
