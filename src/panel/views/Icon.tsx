// The panel's icons (docs/DESIGN.md §12.5), drawn for Store Scan on a 24-pixel grid as lines in the
// text's own colour. They only help the eye: every one stands beside its words.
const ICONS = {
  // The sections.
  overview:
    'M4 11.500V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7.500M3 9l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM10 20v-5h4v5',
  products:
    'M4 4h9l7.500 7.500a1.500 1.500 0 0 1 0 2.100l-6.900 6.900a1.500 1.500 0 0 1-2.100 0L4 13zM8.500 8.500h.01',
  collections: 'M12 3 3 7.500l9 4.500 9-4.500zM3 12l9 4.500 9-4.500M3 16.500 12 21l9-4.500',
  apps: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6',
  images: 'M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15.500 9h.01',
  screenshots:
    'M4 8h3.500L9 5h6l1.500 3H20v11H4zM12 16.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z',
  // What buttons do.
  settings:
    'M4 7h8M18 7h2M4 17h2M12 17h8M15 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  back: 'M10.500 5.500 4 12l6.500 6.500M4 12h16',
  history: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.500 2',
  download: 'M12 4v11M7.500 10.500 12 15l4.500-4.500M4 20h16',
  refresh:
    'M20 11a8 8 0 0 0-14.500-3.500L4 9M4 4v5h5M4 13a8 8 0 0 0 14.500 3.500L20 15M20 20v-5h-5',
  page: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
  pointer: 'M5 4l5 15 2.500-6.500L19 10zM13.500 13.500 19 19',
  area: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  // What kind of page this is.
  website:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3.500 4 3.500 14 0 18M12 3c-3.500 4-3.500 14 0 18',
  closed: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  // What an app is for (SRS F4).
  'email-sms': 'M4 6h16v12H4zM4 7l8 6 8-6',
  reviews:
    'M12 4l2.400 5.100 5.600.7-4.100 3.900 1 5.500-4.900-2.700-4.900 2.700 1-5.500L4 9.800l5.600-.7z',
  chat: 'M4 5h16v11h-9l-5 4v-4H4z',
  'page-builder': 'M4 4h16v16H4zM4 9h16M10 9v11',
  subscriptions:
    'M20 11a8 8 0 0 0-14.500-3.500L4 9M4 4v5h5M4 13a8 8 0 0 0 14.500 3.500L20 15M20 20v-5h-5',
  loyalty:
    'M4 9h16v4H4zM6 13v7h12v-7M12 9v11M12 9C10 9 7 8.500 7 6.500S10.500 4 12 9zM12 9c2 0 5-.500 5-2.500S13.500 4 12 9z',
  upsell: 'M4 17l6-6 4 4 6-8M15 7h5v5',
  search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500 20 20',
  currency:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM14.500 9.500C14 8.500 13 8 12 8c-1.500 0-2.500.8-2.500 2s1 1.700 2.500 2 2.500.8 2.500 2-1 2-2.500 2c-1 0-2-.5-2.500-1.500M12 6.500v11',
  forms: 'M5 4h14v16H5zM8.500 9h7M8.500 13h7M8.500 17h3',
  consent:
    'M12 3l8 3v6c0 4.500-3.500 7.500-8 9-4.500-1.500-8-4.500-8-9V6zM8.500 12l2.500 2.500 4.500-5',
  tracking: 'M5 20v-7M12 20V5M19 20V10',
  other: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}
