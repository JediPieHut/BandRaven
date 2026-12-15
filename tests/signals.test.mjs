import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';

const parserPath = new URL('../dist/services/signalEvidence.js', import.meta.url);
async function parser() {
  assert.ok(existsSync(parserPath), 'build the release evidence service');
  return import(parserPath);
}

test('Bandcamp release notices do not become purchases, and receipts do not enter the inbox', async () => {
  const { parseBandcampNotice, isReceipt } = await parser();
  const notice = { from: 'noreply@bandcamp.com', subject: 'Kei released Blue', text: 'Out now: https://label.bandcamp.com/album/blue?from=feed', html: '' };
  const result = parseBandcampNotice(notice);
  assert.equal(result.artist, 'Kei');
  assert.equal(result.phase, 'release');
  assert.equal(result.url, 'https://label.bandcamp.com/album/blue');
  assert.equal(parseBandcampNotice({ ...notice, from: 'fake@bandcamp.com.invalid' }), null);
  const receipt = { ...notice, subject: 'Bandcamp receipt: Blue by Kei' };
  assert.ok(isReceipt(receipt));
  assert.equal(parseBandcampNotice(receipt), null);
  assert.equal(parseBandcampNotice({ ...notice, subject: 'A new message from Kei', text: notice.text }), null);
  assert.equal(parseBandcampNotice({ ...notice, subject: 'New release from Kei: Blue' }).artist, 'Kei');
  assert.equal(parseBandcampNotice({ ...notice, subject: 'Kei announced a pre-order of Blue' }).phase, 'preorder');
});

test('real MIME decoding produces one disjoint classification for notices and receipts', async () => {
  const { classifyBandcampMessage } = await import('../dist/services/bandcampEmailImport.js');
  const mime = subject => Buffer.from(`From: Bandcamp <noreply@bandcamp.com>\r\nSubject: ${subject}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<a href="https://label.bandcamp.com/album/blue?from=feed&amp;other=1">Blue</a>\r\n`);
  assert.equal((await classifyBandcampMessage({ uid: 3, source: mime('Kei released Blue') })).notice.title, 'Blue');
  assert.equal((await classifyBandcampMessage({ uid: 3, source: mime('Kei released Blue') })).purchase, null);
  const receipt = await classifyBandcampMessage({ uid: 4, source: mime('Your purchase of Blue by Kei') });
  assert.equal(receipt.notice, null);
  assert.equal(receipt.purchase.artistName, 'Kei');
});

test('release mail scanner uses EXAMINE and a bounded UID BODY.PEEK fetch on the wire', { timeout: 8000 }, async () => {
  const { scanBandcampEmails } = await import('../dist/services/bandcampEmailImport.js');
  const commands = [], connections = new Set();
  const source = 'From: noreply@bandcamp.com\r\nSubject: Kei released Blue\r\n\r\nhttps://label.bandcamp.com/album/blue\r\n';
  const server = createServer(socket => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
    socket.setEncoding('utf8');
    socket.write('* PREAUTH [CAPABILITY IMAP4rev1] Local test fixture\r\n');
    let remaining = '';
    socket.on('data', chunk => {
      remaining += chunk;
      const lines = remaining.split('\r\n');
      remaining = lines.pop();
      for (const line of lines) {
        const [tag, ...parts] = line.split(' ');
        const command = parts.join(' ');
        const verb = parts.slice(0, command.startsWith('UID ') ? 2 : 1).join(' ');
        commands.push(['UID SEARCH', 'UID FETCH', 'EXAMINE'].includes(verb) ? command : verb);
        const end = `${tag} OK completed\r\n`;
        if (verb === 'CAPABILITY') socket.write('* CAPABILITY IMAP4rev1\r\n' + end);
        else if (verb === 'LIST' || verb === 'LSUB') socket.write(`* ${verb} (\\HasNoChildren) "/" "INBOX"\r\n` + end);
        else if (verb === 'EXAMINE') socket.write(`* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 1] valid\r\n* OK [UIDNEXT 8] next\r\n${tag} OK [READ-ONLY] examined\r\n`);
        else if (verb === 'UID SEARCH') socket.write('* SEARCH 7\r\n' + end);
        else if (verb === 'UID FETCH') socket.write(`* 1 FETCH (UID 7 RFC822.SIZE ${Buffer.byteLength(source)} INTERNALDATE "22-Jun-2024 12:00:00 +0000" BODY[]<0> {${Buffer.byteLength(source)}}\r\n${source})\r\n${end}`);
        else if (verb === 'LOGOUT') socket.end('* BYE closing\r\n' + end);
        else socket.end(`${tag} BAD unexpected fixture command\r\n`);
      }
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const scan = await scanBandcampEmails({ host: '127.0.0.1', port: server.address().port, secure: false, username: '', password: '', mailbox: 'INBOX' }, { noticesOnly: true })
      .catch(error => { throw new Error(`${error.message}: ${commands.join(', ')}`); });
    assert.equal(scan.notices[0].title, 'Blue');
    assert.equal(scan.purchases.length, 0);
    assert.ok(commands.some(c => /^EXAMINE INBOX/.test(c)), commands.join('\n'));
    assert.ok(commands.some(c => /^UID FETCH 7 .*BODY\.PEEK\[\]<0\.512000>/.test(c)), commands.join('\n'));
    assert.ok(commands.every(c => !/^(?:SELECT|STORE|UID STORE|LOGIN|AUTHENTICATE)\b/.test(c)), commands.join('\n'));
  } finally {
    for (const socket of connections) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});

test('release URLs prove identity across sources, names alone do not prove identity', async () => {
  const { parsePaste, identityFor, evidenceKey } = await parser();
  const url = 'https://label.bandcamp.com/album/blue?utm_source=newsletter';
  assert.equal(identityFor(parsePaste({ text: url })), identityFor(parsePaste({ text: url.split('?')[0], title: 'Blue (LP)', artist: 'Kei' })));
  assert.equal(identityFor(parsePaste({ text: 'Kei released Blue' })), null);
  assert.notEqual(evidenceKey(parsePaste({ text: 'Kei released Blue\nOriginal recording.' })),
    evidenceKey(parsePaste({ text: 'Kei released Blue\nNew recording.' })));
  assert.equal(parsePaste({ text: url }).artist, null);
  assert.equal(parsePaste({ text: 'Blue\nhttps://label.bandcamp.com/album/blue\nhttps://label.bandcamp.com/album/green' }).url, null);
});

test('RSS and Atom preserve dates without mistaking posting dates for release dates', async () => {
  const { parseFeed } = await import('../dist/services/signalFeeds.js');
  const rss = '<rss version="2.0"><channel><item><title><![CDATA[Kei released Blue & Green]]></title><link>https://label.bandcamp.com/album/blue</link><pubDate>Sat, 22 Jun 2024 12:00:00 GMT</pubDate></item></channel></rss>';
  const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Preorder Blue by Kei</title><link rel="self" href="https://example.invalid/self"/><link href="https://label.bandcamp.com/album/blue"/><published>2024-06-22T12:00:00Z</published><summary>Release date: 2027-02-01</summary></entry></feed>';
  assert.equal(parseFeed(rss)[0].title, 'Blue & Green');
  assert.equal(parseFeed(rss)[0].releaseDate, null);
  assert.equal(parseFeed(rss)[0].occurredAt, '2024-06-22T12:00:00.000Z');
  assert.equal(parseFeed(atom)[0].phase, 'preorder');
  assert.equal(parseFeed(atom)[0].releaseDate, '2027-02-01');
  assert.equal(parseFeed(atom)[0].url, 'https://label.bandcamp.com/album/blue');
  assert.throws(() => parseFeed('<!DOCTYPE rss SYSTEM "file:///unused"><rss/>'));
  assert.throws(() => parseFeed('<rss><channel></rss>'));
});
