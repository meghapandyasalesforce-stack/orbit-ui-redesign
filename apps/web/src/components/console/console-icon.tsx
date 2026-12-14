const paths = {
  layers: 'M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
  orgs: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-4m-2-12a4 4 0 0 1 0 8M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  person: 'M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2ZM16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  contacts: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3 11v-1a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v1m-1-6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm4-1h3m-3 4h3',
  message: 'M21 11.5a7.5 7.5 0 0 1-7.5 7.5H11l-6 2 1.2-4.2A7.5 7.5 0 0 1 11 4h2.5a7.5 7.5 0 0 1 7.5 7.5Z',
  warning: 'M10 4.5 2.8 18a2 2 0 0 0 1.8 3h14.8a2 2 0 0 0 1.8-3L14 4.5a2.2 2.2 0 0 0-4 0ZM12 9v4m0 4h.01',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12l3 3 5-6',
  plus: 'M12 5v14M5 12h14',
  logout: 'M10 4H4v16h6m4-12 4 4-4 4m-6-4h13',
};

export type ConsoleIconName = keyof typeof paths;

export function ConsoleIcon({ name }: { name: ConsoleIconName }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
