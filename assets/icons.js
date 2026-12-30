/**
 * PulseLedger SF Symbols — Crisp monochrome/hierarchical vector icons
 * Crafted to match Apple SF Symbols proportions (24x24 viewBox, rounded caps/joins).
 */
(function (global) {
  const PATHS = {
    "chart.bar.xaxis": `<path d="M3.5 19.5h17"/><rect x="5.5" y="12" width="3" height="5.5" rx="1"/><rect x="10.5" y="7" width="3" height="10.5" rx="1"/><rect x="15.5" y="4.5" width="3" height="13" rx="1"/>`,
    "sparkles": `<path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z"/><path d="M18.5 15l.75 2.25L21.5 18l-2.25.75L18.5 21l-.75-2.25L15.5 18l2.25-.75L18.5 15z"/>`,
    "dot.radiowaves.left.and.right": `<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M8.5 8.5a5 5 0 0 0 0 7"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M5.5 5.5a9.2 9.2 0 0 0 0 13"/><path d="M18.5 5.5a9.2 9.2 0 0 1 0 13"/>`,
    "checklist": `<path d="M4.5 7l1.5 1.5L9 5.5"/><path d="M11.5 7h8"/><path d="M4.5 12.5l1.5 1.5L9 11"/><path d="M11.5 12.5h8"/><path d="M4.5 18l1.5 1.5L9 16.5"/><path d="M11.5 18h8"/>`,
    "list.bullet.rectangle": `<rect x="3.5" y="4.5" width="17" height="15" rx="2.8"/><circle cx="7.5" cy="9" r="0.9" fill="currentColor" stroke="none"/><path d="M10.5 9h6"/><circle cx="7.5" cy="12" r="0.9" fill="currentColor" stroke="none"/><path d="M10.5 12h6"/><circle cx="7.5" cy="15" r="0.9" fill="currentColor" stroke="none"/><path d="M10.5 15h4.5"/>`,
    "plus": `<path d="M12 5v14M5 12h14"/>`,
    "plus.circle.fill": `<circle cx="12" cy="12" r="9.5" fill="currentColor" stroke="none" opacity="0.16"/><circle cx="12" cy="12" r="9.5"/><path d="M12 8v8M8 12h8"/>`,
    "square.and.arrow.down": `<path d="M12 3.5v11m0 0l-3.5-3.5M12 14.5l3.5-3.5"/><path d="M5 14.5v3.2A2.3 2.3 0 0 0 7.3 20h9.4a2.3 2.3 0 0 0 2.3-2.3v-3.2"/>`,
    "square.and.arrow.up": `<path d="M12 14.5v-11m0 0L8.5 7M12 3.5L15.5 7"/><path d="M5 14.5v3.2A2.3 2.3 0 0 0 7.3 20h9.4a2.3 2.3 0 0 0 2.3-2.3v-3.2"/>`,
    "slider.horizontal.3": `<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--surface-control, #fff)"/><circle cx="15" cy="12" r="2" fill="var(--surface-control, #fff)"/><circle cx="10.5" cy="17" r="2" fill="var(--surface-control, #fff)"/>`,
    "sun.max": `<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`,
    "moon.stars": `<path d="M18.5 14.8A7.2 7.2 0 0 1 9.2 5.5a7.2 7.2 0 1 0 9.3 9.3z"/><path d="M16.5 4.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5.5-1.5z" stroke-width="1.2"/>`,
    "circle.lefthalf.filled": `<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" stroke="none"/>`,
    "clock": `<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3.2 2"/>`,
    "flame": `<path d="M12.3 3.5c.8 3.2-2.8 4.8-2.8 8.2 0 1.4.8 2.4 1.8 2.8-.6-1.2-.2-2.5.9-3.3 1.4 1.2 2.8 2.7 2.8 4.8a4.8 4.8 0 0 1-9.6 0c0-3.8 3.3-6.4 4.2-8.7.5-1.3.7-2.6 2.7-3.8z"/><path d="M12.3 3.5c3.2 2.4 6.2 6 6.2 10.7a6.5 6.5 0 0 1-13 0"/>`,
    "calendar": `<rect x="3.5" y="5" width="17" height="15.5" rx="2.8"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/>`,
    "repeat": `<path d="M17 4.5l2.5 2.5L17 9.5"/><path d="M5 11.5V9.8A2.8 2.8 0 0 1 7.8 7h11.7"/><path d="M7 19.5L4.5 17 7 14.5"/><path d="M19 12.5v1.7a2.8 2.8 0 0 1-2.8 2.8H4.5"/>`,
    "cup.and.saucer": `<path d="M5 8h10.5v5.5A4.5 4.5 0 0 1 11 18H9.5A4.5 4.5 0 0 1 5 13.5V8z"/><path d="M15.5 9.5h1.8a2.2 2.2 0 0 1 0 4.4h-1.8"/><path d="M4 20.5h13"/>`,
    "heart.text.square": `<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M12 16s-4-2.4-4-5.1a2.3 2.3 0 0 1 4-1.5 2.3 2.3 0 0 1 4 1.5c0 2.7-4 5.1-4 5.1z"/>`,
    "waveform.path.ecg": `<path d="M3 12h4l2.2-6 3.6 12 2.4-6H21"/>`,
    "shield.checkered": `<path d="M12 3.2l7 2.8v5.8c0 4.6-3 7.8-7 9-4-1.2-7-4.4-7-9V6l7-2.8z"/><path d="M9.3 12.2l1.8 1.8 3.8-4"/>`,
    "externaldrive": `<rect x="3.5" y="5.5" width="17" height="13" rx="2.8"/><path d="M3.5 14h17"/><circle cx="16.8" cy="16.3" r="0.9" fill="currentColor" stroke="none"/>`,
    "magnifyingglass": `<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.6 15.6L20 20"/>`,
    "pencil": `<path d="M15.8 4.8l3.4 3.4L8.5 18.9 4.5 20l1.1-4 10.2-11.2z"/>`,
    "trash": `<path d="M5 7h14M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7"/><path d="M6.8 7l.8 12a1.8 1.8 0 0 0 1.8 1.7h5.2a1.8 1.8 0 0 0 1.8-1.7L17.2 7"/>`,
    "xmark": `<path d="M6 6l12 12M18 6L6 18"/>`,
    "doc.on.doc": `<rect x="8.5" y="7.5" width="11" height="13" rx="2"/><path d="M15.5 7.5V5.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/>`,
    "checkmark.circle.fill": `<circle cx="12" cy="12" r="9.5" fill="currentColor" stroke="none" opacity="0.16"/><circle cx="12" cy="12" r="9.5"/><path d="M8.5 12.2l2.3 2.3 4.8-5"/>`,
    "exclamationmark.triangle": `<path d="M10.7 4.4L3.6 17a1.5 1.5 0 0 0 1.3 2.2h14.2a1.5 1.5 0 0 0 1.3-2.2L13.3 4.4a1.5 1.5 0 0 0-2.6 0z"/><path d="M12 9.5v4"/><circle cx="12" cy="16.2" r="0.8" fill="currentColor" stroke="none"/>`,
    "arrow.triangle.branch": `<circle cx="7" cy="6" r="2.2"/><circle cx="17" cy="6" r="2.2"/><circle cx="7" cy="18" r="2.2"/><path d="M7 8.2v7.6M17 8.2c0 4.2-10 3.2-10 7.6"/>`,
    "target": `<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>`,
    "eye": `<path d="M2.8 12s3.4-6 9.2-6 9.2 6 9.2 6-3.4 6-9.2 6-9.2-6-9.2-6z"/><circle cx="12" cy="12" r="2.6"/>`,
    "arrow.clockwise": `<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.2"/><path d="M20 4.8v4.4h-4.4"/>`,
    "folder.badge.plus": `<path d="M3.5 7.2A2.2 2.2 0 0 1 5.7 5h4l1.8 2h6.8a2.2 2.2 0 0 1 2.2 2.2v8.1a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V7.2z"/><path d="M12 10.5v5M9.5 13h5"/>`,
    "chevron.right": `<path d="M9.5 6l6 6-6 6"/>`,
    "star.fill": `<path d="M12 3.8l2.5 5 5.5.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.5-.8 2.5-5z" fill="currentColor" stroke="none"/>`,
    "arrow.up.right": `<path d="M7 17L17 7M9 7h8v8"/>`,
    "arrow.down.right": `<path d="M7 7l10 10M17 9v8H9"/>`,
  };

  function sfIcon(name, size = 16, cls = "") {
    const body = PATHS[name] || PATHS["sparkles"];
    return `<svg class="sf-icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  global.sfIcon = sfIcon;
})(window);
