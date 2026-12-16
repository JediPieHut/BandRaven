/* Phase 2 shell: reflect navigation without replacing the router or the dock. */
(() => {
  'use strict';
  const rail = document.getElementById('railNav');
  const view = document.getElementById('view');
  const current = document.getElementById('br-ph2-current');
  if (!rail || !view || !current || !window.BR) return;

  function syncNavigation() {
    const active = rail.querySelector('.rail-item.active');
    for (const link of rail.querySelectorAll('.rail-item')) {
      if (link === active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const route = BR.state.route;
    current.textContent = active?.querySelector('.rail-label')?.textContent ||
      (route === 'history' ? 'Release history' : '') ||
      view.querySelector('h1')?.textContent?.trim() || 'BandRaven';
  }

  const observer = new MutationObserver(syncNavigation);
  observer.observe(rail, { childList: true });
  observer.observe(view, { childList: true });
  syncNavigation();
})();
