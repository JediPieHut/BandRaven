import { classify, post } from './workflow.js';

export function attachWorker(chrome, fetcher = fetch) {
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message?.path !== 'resolve-link' && message?.path !== 'import-link') return;
    // Once dispatched, a save need not keep the popup open to finish.
    void post(message.path, message.body, fetcher).then(result => {
      reply(result);
      // A catalogue refresh is independent of the committed library change.
      if (message.path === 'import-link' && classify(message.body?.url)?.provider === 'discogs' && ['added', 'linked'].includes(result?.status) &&
          ['artist', 'label'].includes(result.kind) && typeof result.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(result.id)) {
        void fetcher(`https://bandraven.com/library/${result.kind}s/${result.id}/sync`, {
          method: 'POST', credentials: 'include', redirect: 'error', body: '{}', headers: { 'Content-Type': 'application/json' },
        }).catch(() => {});
      }
    }, () => {
      reply({ problem: { state: 'error', message: 'BandRaven couldn’t complete the request.' } });
    });
    return true;
  });
}

if (globalThis.chrome?.runtime?.onMessage) attachWorker(chrome);
