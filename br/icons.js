/* BandRaven — icon set (inline SVG strings, 24x24, stroke=currentColor) */
window.IC = (function () {
  // width/height="1em" is a defensive default so an icon with no CSS sizing
  // renders at text size instead of the browser's 300x150 replaced-element
  // fallback. Any CSS width/height rule still overrides these attributes.
  const s = (p, extra = "") =>
    `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${p}</svg>`;
  return {
    // nav
    releases: s('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.4"/>'),
    events: s('<path d="M7 3.5v3M17 3.5v3"/><rect x="4" y="5.5" width="16" height="16" rx="2"/><path d="M4 10h16"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>'),
    library: s('<path d="M4 6h11M4 12h11M4 18h7"/><circle cx="19" cy="16.5" r="2.2"/><path d="M21.2 16.5V9l-3 1"/>'),
    purchase: s('<path d="M5 7h14l-1.2 9.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>'),
    settings: s('<path d="M6 8h12M6 16h12"/><circle cx="9" cy="8" r="2.2" fill="var(--bg-elev)"/><circle cx="15" cy="16" r="2.2" fill="var(--bg-elev)"/>'),
    // ui
    search: s('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.5-3.5"/>'),
    plus: s('<path d="M12 5v14M5 12h14"/>'),
    check: s('<path d="m4 12 5 5L20 6"/>'),
    x: s('<path d="M6 6l12 12M18 6 6 18"/>'),
    cart: s('<path d="M5 7h14l-1.2 9.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>'),
    queue: s('<path d="M4 7h10M4 12h10M4 17h6"/><path d="M17 13v6M20 16h-6"/>'),
    sync: s('<path d="M3.5 12a8.5 8.5 0 0 1 14.5-6M20.5 12a8.5 8.5 0 0 1-14.5 6"/><path d="M18 3v3.2h-3.2M6 21v-3.2h3.2"/>'),
    arrow: s('<path d="M5 12h13M13 6l6 6-6 6"/>'),
    chevR: s('<path d="m9 6 6 6-6 6"/>'),
    chevD: s('<path d="m6 9 6 6 6-6"/>'),
    chevU: s('<path d="m6 15 6-6 6 6"/>'),
    pause: s('<rect x="7.5" y="6" width="3" height="12" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="6" width="3" height="12" rx="1" fill="currentColor" stroke="none"/>'),
    playFill: s('<path d="M8 6.2v11.6a.6.6 0 0 0 .92.5l9-5.8a.6.6 0 0 0 0-1l-9-5.8a.6.6 0 0 0-.92.5Z" fill="currentColor" stroke="none"/>'),
    chevU: s('<path d="m6 15 6-6 6 6"/>'),
    pause: s('<rect x="7.5" y="6" width="3" height="12" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="6" width="3" height="12" rx="1" fill="currentColor" stroke="none"/>'),
    playFill: s('<path d="M8 6.2v11.6a.6.6 0 0 0 .92.5l9-5.8a.6.6 0 0 0 0-1l-9-5.8a.6.6 0 0 0-.92.5Z" fill="currentColor" stroke="none"/>'),
    dismiss: s('<path d="M6 6l12 12M18 6 6 18"/>'),
    lock: s('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    user: s('<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19a6.5 6.5 0 0 1 13 0"/>'),
    bell: s('<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
    shield: s('<path d="M12 3l7 3v5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3Z"/>'),
    card: s('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>'),
    link: s('<path d="M10 14a4 4 0 0 0 5.66 0l2.83-2.83a4 4 0 0 0-5.66-5.66L11.5 6.5"/><path d="M14 10a4 4 0 0 0-5.66 0l-2.83 2.83a4 4 0 0 0 5.66 5.66L12.5 17.5"/>'),
    trash: s('<path d="M5 7h14M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/>'),
    ext: s('<path d="M14 5h5v5M19 5l-8 8M11 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
    grip: s('<circle cx="9" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="15" cy="18" r="1.3"/>'),
    info: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>'),
    play: s('<circle cx="12" cy="12" r="8.5"/><path d="M10 9l5 3-5 3z" fill="currentColor"/>'),
    eye: s('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.5"/>'),
    // brand glyphs (simplified, monochrome marks)
    apple: s('<path d="M16 13c0-2.2 1.7-3.2 1.8-3.3-1-1.4-2.5-1.6-3-1.7-1.3-.13-2.5.76-3.1.76-.64 0-1.6-.74-2.7-.72-1.4.02-2.7.8-3.4 2.05-1.45 2.5-.37 6.23 1.04 8.28.69 1 1.5 2.13 2.57 2.09 1.03-.04 1.42-.67 2.67-.67s1.6.67 2.7.65c1.12-.02 1.82-1.02 2.5-2.03.5-.73.74-1.36.9-1.86-2-.78-2.98-3.27-2.98-3.27Z"/><path d="M14.5 6.3c.56-.68.94-1.62.84-2.55-.81.03-1.79.54-2.37 1.22-.52.6-.98 1.56-.86 2.47.9.07 1.83-.46 2.39-1.14Z" fill="currentColor" stroke="none"/>'),
    spotify: s('<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5c3-.8 6.3-.4 8.7 1M8 12.6c2.4-.6 5-.3 6.9 1M8.4 15.4c1.8-.4 3.7-.2 5.2.8"/>'),
    bandcamp: s('<rect x="3.5" y="7" width="17" height="10" rx="1.5"/><path d="M9 9.5 6.5 14.5h6L15 9.5Z" fill="currentColor" stroke="none"/>'),
    discogs: s('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/>'),
    beatport: s('<circle cx="12" cy="12" r="9"/><path d="M9 8v8M9 12a3 3 0 1 0 3 3"/>'),
    pencil: s('<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>'),
    raven: s('<path d="M4 14c0-3 2-6 5.5-6.5C11 5 13.5 4 16 5c-1 .5-1.5 1.2-1.5 1.2S17 6 18.5 7.5c-1 0-1.5.3-1.5.3s2.2.7 2.5 3c-1.2-1-2.2-1-2.2-1 .8 1.2.4 2.7-.8 3.7-2 1.7-5 1.8-7 .3l-2 2.2.4-2.4C5 16 4 15 4 14Z" fill="currentColor" stroke="none"/><circle cx="13.4" cy="9" r=".7" fill="var(--bg)" stroke="none"/>'),
  };
})();
