/**
 * The small wt-tunnel mark, assets/brand/wt-tunnel-small.svg, as the pages' favicon. It is inlined
 * as a data URI, so the pages load nothing from elsewhere; a test keeps it equal to the file.
 */
const markSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>wt-tunnel</title><defs><linearGradient id="wt-tunnel-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d4ed8"/><stop offset="1" stop-color="#172554"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#wt-tunnel-bg)"/><path d="M12 56V32a20 20 0 0 1 40 0v24" fill="none" stroke="#5eead4" stroke-width="8" stroke-linecap="round"/><path d="M32 56V36" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/><circle cx="32" cy="31" r="7" fill="#fff"/></svg>';

const faviconLink = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(markSvg)}">`;

export { faviconLink, markSvg };
