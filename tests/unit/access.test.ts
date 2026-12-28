// The panel's record of the click's store access (docs/DESIGN.md §12.3, D56).
import { describe, expect, it, vi } from 'vitest';
import { ClickAccess } from '../../src/app/access';

const STORE = 'https://shop.example';

describe('click access', () => {
  it('[D56] ends when the store’s tab closes or leaves the site, not on a tab switch', async () => {
    const access = new ClickAccess(() => Promise.resolve(false));
    const changed = vi.fn();
    access.follow(changed);
    access.readable(1, STORE);
    expect(access.hasEnded(STORE)).toBe(false);
    // Another tab read, or refused: the store's tab is untouched.
    await access.lost(2);
    expect(access.hasEnded(STORE)).toBe(false);
    // The store's tab now shows another site.
    access.readable(1, 'https://elsewhere.example');
    await vi.waitFor(() => expect(access.hasEnded(STORE)).toBe(true));
    expect(changed).toHaveBeenCalledTimes(1);
    // A new click on the store gives access again.
    access.readable(3, STORE);
    expect(access.hasEnded(STORE)).toBe(false);
    await access.lost(3);
    expect(access.hasEnded(STORE)).toBe(true);
  });

  it('[D56] another tab still on the store, or lasting access, keeps it', async () => {
    const lasting = vi.fn((origin: string) => Promise.resolve(origin === 'https://kept.example'));
    const access = new ClickAccess(lasting);
    access.readable(1, STORE);
    access.readable(2, STORE);
    await access.lost(1);
    expect(access.hasEnded(STORE)).toBe(false);
    expect(lasting).not.toHaveBeenCalled();
    access.readable(5, 'https://kept.example');
    await access.lost(5);
    expect(access.hasEnded('https://kept.example')).toBe(false);
    expect(access.watches(2)).toBe(true);
    expect(access.watches(1)).toBe(false);
  });

  it('[D56] [D57] lasting access to the site, given or taken away, counts too', async () => {
    let lasting = false;
    const access = new ClickAccess(() => Promise.resolve(lasting));
    const changed = vi.fn();
    access.readable(1, STORE);
    await access.lost(1);
    access.follow(changed);
    access.given('https://elsewhere.example');
    expect(changed).not.toHaveBeenCalled();
    lasting = true;
    access.given(STORE);
    expect(access.hasEnded(STORE)).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    // Taken away with no tab on the store: ended again. A tab on it has its own click.
    lasting = false;
    await access.takenAway(STORE);
    expect(access.hasEnded(STORE)).toBe(true);
    access.readable(2, STORE);
    await access.takenAway(STORE);
    expect(access.hasEnded(STORE)).toBe(false);
  });
});
