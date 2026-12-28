// The saved stores as History lists them (SRS F13; docs/DESIGN.md §7.2): a store reached through two
// domains has an entry for each, shown together.

export interface ListedStore {
  /** The store's host. */
  storeKey: string;
  name?: string;
  /** What one Shopify store has once, whatever domain it was opened on. */
  myshopifyDomain?: string;
  lastUsedAt: number;
}

export interface StoreEntry<Store extends ListedStore> {
  store: Store;
  /** The other addresses of the same Shopify store in the list. */
  also: string[];
}

/** Last used first; the entries of one Shopify store follow the latest of them. */
export function storeEntries<Store extends ListedStore>(
  stores: readonly Store[],
): StoreEntry<Store>[] {
  const groups = new Map<string, Store[]>();
  for (const store of stores.toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)) {
    // Its own address may be the myshopify.com one.
    const shop = store.myshopifyDomain ?? store.storeKey;
    const group = groups.get(shop);
    if (group === undefined) groups.set(shop, [store]);
    else group.push(store);
  }
  return [...groups.values()].flatMap((group) =>
    group.map((store) => ({
      store,
      also: group.filter((other) => other !== store).map(({ storeKey }) => storeKey),
    })),
  );
}
