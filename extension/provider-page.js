// Chrome serializes this function for activeTab injection. Keep it self-contained.
export function readProviderPage(provider, type) {
  if (provider !== 'discogs') return null;
  const canonical = document.querySelector('link[rel="canonical"]')?.href ??
    document.querySelector('meta[property="og:url"]')?.content;
  const url = location.href;
  const credits = [];
  function add(rawUrl, name, kind) {
    if (credits.length >= 100 || typeof rawUrl !== 'string' || !rawUrl.trim() || typeof name !== 'string') return;
    try { credits.push({ url: new URL(rawUrl, url).href, name: name.trim(), kind }); }
    catch { /* No profile link. */ }
  }
  const heading = document.querySelector('main h1') ?? document.querySelector('#page_content h1, h1');
  if (type === 'artist' || type === 'label') return { url, canonical, heading: heading?.textContent };

  function links(container, kind) {
    if (!container) return;
    const anchors = container.matches('a[href]') ? [container] : container.querySelectorAll('a[href]');
    for (const a of anchors) add(a.href, a.textContent, kind);
  }

  links(heading, 'artist');
  for (const node of document.querySelectorAll('[itemprop~="byArtist"], [itemprop~="recordLabel"]')) {
    links(node, node.getAttribute('itemprop').split(/\s+/).includes('recordLabel') ? 'label' : 'artist');
  }
  for (const row of document.querySelectorAll('tr, [role="row"], .head')) {
    if (row.matches('.head')) {
      if (/^labels?:$/i.test(row.textContent.trim()) && row.nextElementSibling?.matches('.content')) links(row.nextElementSibling, 'label');
    } else if (/^labels?:?$/i.test(row.firstElementChild?.textContent.trim() ?? '')) {
      links(row, 'label');
    }
  }

  schemaCredits();
  return { url, canonical, credits };

  function schemaCredits() {
    // Use only profile links attached to a release/track's explicit schema credits.
    const list = value => Array.isArray(value) ? value : value ? [value] : [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      if (script.textContent.length > 200_000) continue;
      let data;
      try { data = JSON.parse(script.textContent); } catch { continue; }
      const items = [...list(data), ...list(data?.['@graph'])];
      const entities = new Map(items.filter(item => typeof item?.['@id'] === 'string').map(item => [item['@id'], item]));
      for (const item of items) {
        if (!list(item?.['@type']).some(t => typeof t === 'string' && /^(?:https?:\/\/schema\.org\/)?Music(?:Album|Recording|Release)$/.test(t))) continue;
        for (const [field, kind] of [['byArtist', 'artist'], ['recordLabel', 'label']]) {
          for (const person of list(item[field])) {
            const entity = entities.get(typeof person === 'string' ? person : person?.['@id']);
            add(person?.url ?? entity?.url ?? person?.['@id'], person?.name ?? entity?.name, kind);
          }
        }
      }
    }
  }
}
