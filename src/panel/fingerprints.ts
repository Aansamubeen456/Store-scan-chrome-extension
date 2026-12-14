// The app and theme list in use (SRS F15), as start-up seeded it, for every view that labels a
// theme (F3). The default matches nothing, so no view can claim an official name without it.
import { createContext } from 'react';
import { EMPTY_LIST, type FingerprintList } from '../core/fingerprints/list';

export const FingerprintsContext = createContext<FingerprintList>(EMPTY_LIST);
