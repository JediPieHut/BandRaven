import { openPage, saveChoice } from './workflow.js';
import { readProviderPage } from './provider-page.js';

const messages = {
  unsupported: 'Open a Discogs or Bandcamp artist, label, release, or track page.',
  empty: 'No artist or label found. Try opening the artist or label’s profile.',
  pick: 'Choose an artist or label to save.',
  manual: 'Confirm the Bandcamp profile name and type.',
  bandcampRelease: 'Open the artist or label’s Bandcamp profile, then click the toolbar button again.',
  login: 'Sign in to BandRaven, then click the toolbar button again.',
};

const savedMessages = {
  added: name => `Added ${name} to your library.`,
  linked: name => `Linked ${name} to its library entry.`,
  duplicate: name => `${name} is already in your library.`,
};

export async function startPopup(chrome, doc) {
  const status = doc.getElementById('status');
  const choices = doc.getElementById('choices');
  const account = doc.getElementById('account');
  const send = (path, body) => chrome.runtime.sendMessage({ path, body });
  let saving = false;

  async function save(choice) {
    if (saving) return;
    saving = true;
    choices.hidden = true;
    status.textContent = 'Saving to your library…';
    status.focus();
    try { render(await saveChoice(choice, send)); }
    catch { render({ state: 'error', message: 'Couldn’t confirm the save. Check your BandRaven library.' }); }
  }

  function render(result) {
    status.className = result.state;
    status.textContent = result.state === 'error' ? result.message : result.state === 'saved'
      ? savedMessages[result.status](result.name) : messages[result.state];
    account.hidden = result.state !== 'login' && result.state !== 'saved';
    account.textContent = result.state === 'login' ? 'Open BandRaven to sign in' : 'Open BandRaven';
    choices.replaceChildren();
    choices.hidden = !['pick', 'manual'].includes(result.state);
    if (result.state === 'manual') {
      const form = doc.createElement('form');
      const field = (text, control) => {
        const label = doc.createElement('label');
        label.textContent = text;
        label.append(control);
        form.append(label);
      };
      const url = doc.createElement('p');
      url.textContent = result.url;
      form.append(url);
      const name = doc.createElement('input');
      name.type = 'text';
      name.maxLength = 256;
      name.required = true;
      field('Name', name);
      const kind = doc.createElement('select');
      kind.required = true;
      for (const [value, text] of [['', 'Choose a type'], ['artist', 'Artist'], ['label', 'Label']]) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        kind.append(option);
      }
      field('Type', kind);
      const button = doc.createElement('button');
      button.type = 'submit';
      button.textContent = 'Save profile';
      form.append(button);
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (name.value?.trim() && kind.value) return save({ url: result.url, name: name.value, kind: kind.value });
      });
      choices.append(form);
      return;
    }
    if (result.state !== 'pick') return;

    for (const choice of result.choices) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = `${choice.kind === 'artist' ? 'Artist' : 'Label'}: ${choice.name}`;
      button.addEventListener('click', () => save(choice));
      choices.append(button);
    }
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const readPage = Number.isInteger(tab?.id) ? async page => {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: readProviderPage, args: [page.provider, page.type],
      });
      return injection?.result;
    } : undefined;
    render(await openPage(tab?.url, send, readPage));
  } catch {
    render({ state: 'error', message: 'Couldn’t complete the request. Check your BandRaven library before trying again.' });
  }
}

if (globalThis.document && globalThis.chrome?.runtime) void startPopup(chrome, document);
