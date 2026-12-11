import { describe, expect, it } from 'vitest';
import {
  connectKey,
  isConnectHandoff,
  isConnectMessage,
  newerHandoff,
} from '../../src/shared/connect';

describe('[D12] click hand-off from the service worker to the panel', () => {
  const handoff = { tabId: 7, windowId: 3, at: 1_000 };

  it('stores one hand-off per window', () => {
    expect(connectKey(3)).toBe('connect:3');
  });

  it('accepts a well-formed hand-off and message', () => {
    expect(isConnectHandoff(handoff)).toBe(true);
    expect(isConnectMessage({ v: 1, type: 'connect', ...handoff })).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'connect'],
    ['a negative tab id', { ...handoff, tabId: -1 }],
    ['a fractional window id', { ...handoff, windowId: 1.5 }],
    ['a text time', { ...handoff, at: '1000' }],
    ['a missing tab id', { windowId: 3, at: 1_000 }],
  ])('refuses %s', (_label, value) => {
    expect(isConnectHandoff(value)).toBe(false);
  });

  it('refuses a message of another type', () => {
    expect(isConnectMessage({ v: 1, type: 'other', ...handoff })).toBe(false);
  });

  it('refuses a message from another protocol version (an older build, §4.3)', () => {
    expect(isConnectMessage({ type: 'connect', ...handoff })).toBe(false);
    expect(isConnectMessage({ v: 2, type: 'connect', ...handoff })).toBe(false);
  });

  it('keeps the newer hand-off whichever arrives first', () => {
    const older = { ...handoff, at: 1_000 };
    const newer = { ...handoff, tabId: 9, at: 2_000 };
    expect(newerHandoff(null, older)).toBe(older);
    expect(newerHandoff(older, newer)).toBe(newer);
    expect(newerHandoff(newer, older)).toBe(newer);
  });
});
