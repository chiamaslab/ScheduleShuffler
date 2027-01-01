// Stroke icons share a 24px grid.
const paths = {
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M8 14h1m3 0h1m3 0h1m-9 3h1m3 0h1',
  people:'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 3.5a4 4 0 0 1 0 7.5m2 3a5 5 0 0 1 4 5v2',
  off:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M9 15.5h6',
  sliders:'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  moon:'M21 13a9.3 9.3 0 0 1-10-10A9.3 9.3 0 1 0 21 13Z',
  sun:'M16.5 12a4.5 4.5 0 1 0-9 0 4.5 4.5 0 1 0 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5',
  folder:'M2 7V5q0-1 2-1h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM2 10h20',
  layers:'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  download:'M12 3v12m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
  grid:'M3 4h18v16H3zM3 10h18M3 15h18M9 4v16',
  print:'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6ZM17 11.5h1',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 3 1.5 1.5 0 0 0-1 1.5V14m0 3v.2',
  lock:'M6 10h12q1 0 1 1v9q0 1-1 1H6q-1 0-1-1v-9q0-1 1-1ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  check:'M4 12l5 5L20 6',
  complete:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7 12l3.5 3.5L17 9',
  shield:'M12 2 3.5 5v6c0 5 4 9 8.5 11 4.5-2 8.5-6 8.5-11V5ZM8 12l3 3 5-6',
  shuffle:'M3 6h2q3 0 5 3m4 6q2 3 5 3h2m-3-3 3 3-3 3M3 18h2c6 0 8-12 14-12h2m-3-3 3 3-3 3',
  undo:'M3 10h12a6 6 0 0 1 0 12h-4M8 5l-5 5 5 5',
  edit:'m4 16 13-13 4 4-13 13-5 1ZM14 6l4 4',
  left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',
  close:'m6 6 12 12M6 18 18 6',plus:'M12 4v16M4 12h16',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  link:'m10 14 4-4m-6-1-3 3a5 5 0 1 0 7 7l3-3M9 8l3-3a5 5 0 1 1 7 7l-3 3',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  userOff:'M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 6a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 10h6'
};
export const icon = key => '<svg aria-hidden="true" class="icon i-'+key+'" viewBox="0 0 24 24"><path d="'+paths[key]+'"/></svg>';
