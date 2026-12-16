// npm run build, then set BANDRAVEN_TEST_PG_BIN to run against a fresh cluster.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import bcrypt from 'bcrypt';
import pg from 'pg';

const bin = process.env.BANDRAVEN_TEST_PG_BIN;
const feedPath = '/library/releases';
const previousPath = feedPath + '/previous';

test('one Releases click imports a ten-page catalogue through the compiled app and durable feed', {skip:!bin,timeout:100_000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'brw.'));
  const data = join(dir,'data');
  const socket = join(dir,'.s.PGSQL.5432');
  const guard = join(dir,'guard.cjs');
  const providerDates = join(dir,'provider.json');
  const providerLog = join(dir,'provider.log');
  let cluster, app, sql, browser;
  const execPg = (tool, args) => execFileSync(join(bin,tool),args,{
    env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,LC_ALL:'C',TZ:'UTC'},
    stdio:['ignore','pipe','pipe'],timeout:15_000,
  });
  t.after(async () => {
    try {
      await browser?.close();
      if (app && app.exitCode === null && app.signalCode === null) { app.kill(); await once(app,'exit'); }
      await sql?.end();
      if (cluster) execPg('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
    } finally { await rm(dir,{recursive:true,force:true}); }
  });
  execPg('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','--no-sync']);
  execPg('pg_ctl',['-D',data,'-l',join(dir,'pg.log'),'-o',`-h '' -k '${dir}' -p 5432`,'-w','start']);
  cluster = true;
  const portReservation = createServer().listen(0,'127.0.0.1');
  await once(portReservation,'listening');
  const { port } = portReservation.address();
  await new Promise(resolve => portReservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  await writeFile(guard,`
    const fs = require('node:fs');
    const net = require('node:net');
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.origin !== 'https://api.discogs.com' || url.pathname !== '/labels/88301/releases') throw Error('Fixture blocks provider fetch');
      const page = Number(url.searchParams.get('page'));
      if (page < 1 || page > 10) throw Error('Unexpected provider page');
      fs.appendFileSync(${JSON.stringify(providerLog)}, String(page) + '\\n');
      const window = JSON.parse(fs.readFileSync(${JSON.stringify(providerDates)}, 'utf8'));
      return Response.json({pagination:{page,pages:10},releases:[{
        id:88310 + page, title:'Archive Fixture ' + page, artist:'Fixture Artist', type:'release',
        released:window.since, year:Number(window.since.slice(0,4)), catno:'FIX-' + page
      }]});
    };
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
      if (opts !== ${JSON.stringify(socket)} && opts?.path !== ${JSON.stringify(socket)}) throw Error('Fixture blocks provider sockets');
      return connect.apply(this,args);
    };
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (port, _host, callback) { return listen.call(this,port,'127.0.0.1',callback); };
  `);
  app = spawn(process.execPath,['--require',guard,'dist/index.js'],{
    cwd:new URL('../',import.meta.url),
    env:{PATH:process.env.PATH,NODE_ENV:'test',TZ:'UTC',PORT:String(port),PUBLIC_HOST:`127.0.0.1:${port}`,
      DOTENV_CONFIG_PATH:join(dir,'unused.env'),DATABASE_URL:`postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}&port=5432`},
    stdio:['ignore','pipe','pipe'],
  });
  let output = '';
  for (const stream of [app.stdout,app.stderr]) stream.on('data',bytes => { output += bytes; });
  const api = (path, options = {}) => fetch(base+path,{signal:AbortSignal.timeout(4000),...options});
  let ready;
  for (let i=0;i<80 && app.exitCode===null;i++) {
    ready = await api('/ready').catch(() => null);
    if (ready?.ok) break;
    await sleep(100);
  }
  assert.equal(ready?.status,200,output);
  sql = new pg.Client({host:dir,port:5432,user:'fixture',database:'postgres'});
  await sql.connect();
  const password = 'synthetic-browser-password';
  const hash = await bcrypt.hash(password,4);
  await sql.query(`INSERT INTO users (id,email,username,display_name,password_hash,email_verified,preferences)
    VALUES ('browser-fixture','browser@example.test','browser-fixture','Browser Fixture',$1,true,'{"autosync":false}')`,[hash]);
  async function login() {
    const response = await api('/auth/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({emailOrUsername:'browser-fixture',password})});
    assert.equal(response.status,200);
    return response.headers.getSetCookie()[0].split(';')[0];
  }
  const cookie = await login();
  const authenticated = (path, options = {}) => api(path,{...options,headers:{cookie,...options.headers}});
  const label = await authenticated('/library/import-link',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({kind:'label',name:'Fixture Press',url:'https://www.discogs.com/label/88301'})});
  assert.equal(label.status,200);
  await sql.query(`INSERT INTO watchlist_artists (id,user_id,name,normalized_name)
    VALUES ('recent-artist','browser-fixture','Recent Fixture','recent fixture')`);
  await sql.query(`INSERT INTO releases (id,user_id,artist_id,artist_name,title,source,release_date)
    SELECT 'recent-' || n,'browser-fixture','recent-artist','Recent Fixture','Recent ' || n,'musicbrainz',CURRENT_DATE::text
    FROM generate_series(1,200) n`);

  browser = await chromium.launch({executablePath:process.env.BR_CHROMIUM || undefined,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const context = await browser.newContext({viewport:{width:390,height:850},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await context.route('**/*', route => route.request().url().startsWith(base+'/') ? route.continue() : route.abort());
  const split = cookie.indexOf('=');
  await context.addCookies([{name:cookie.slice(0,split),value:cookie.slice(split+1),url:base}]);
  await context.addInitScript(() => {
    if (!localStorage.getItem('br_state_v1')) localStorage.setItem('br_state_v1',JSON.stringify({_settings:{monthsBack:1,autosync:false}}));
    localStorage.setItem('br_autosync_at',String(Date.now()));
  });
  const page = await context.newPage();
  const errors = [], sent = [], replies = [];
  page.on('pageerror',error => errors.push(error.message));
  page.on('request',req => {
    const url = new URL(req.url());
    if ([previousPath,feedPath].includes(url.pathname)) sent.push({path:url.pathname,query:url.searchParams,method:req.method(),
      contentType:req.headers()['content-type'],body:req.postDataJSON()});
  });
  page.on('response',response => {
    if (new URL(response.url()).pathname === previousPath && response.request().method() === 'POST') {
      replies.push(response.json().then(body => ({status:response.status(),body})));
    }
  });
  const dates = page.waitForResponse(r => new URL(r.url()).pathname === previousPath && r.request().method() === 'GET');
  await page.goto(base+'/app.html#releases');
  const dateResponse = await dates;
  assert.equal(dateResponse.status(),200);
  const requested = await dateResponse.json();
  await writeFile(providerDates,JSON.stringify(requested));
  const grid = page.locator('#relGrid');
  const oldCard = grid.getByText('Archive Fixture 10',{exact:true});
  await expect(grid.getByText('Recent 200',{exact:true})).toBeVisible();
  await expect(oldCard).toHaveCount(0);
  await expect(page.locator('#relPreviousDates')).toHaveText(`Next: ${requested.since} to ${requested.until}`);
  await page.getByRole('button',{name:'Load previous 3 months',exact:true}).tap();
  await expect(page.locator('#relPreviousStatus')).toContainText('Still checking',{timeout:45_000});
  await expect(oldCard).toBeVisible({timeout:55_000});
  await expect(grid.getByText('Recent 200',{exact:true})).toBeVisible();
  await expect(page.locator('#relPreviousStatus')).toContainText(`10 releases added for ${requested.since} to ${requested.until}.`);
  await expect(page.locator('#relPrevious').getByRole('link',{name:'Open Library'})).toBeVisible();
  const batches = await Promise.all(replies);
  assert.ok(batches.length > 1 && batches.length <= 6);
  assert.ok(batches.slice(0,-1).every(batch => batch.status === 200 && batch.body.partial === true && batch.body.continueWindow === true));
  const last = batches.at(-1);
  assert.equal(last.status,200);
  assert.equal(last.body.partial,false);
  assert.equal(last.body.continueWindow,false);
  assert.notDeepEqual(last.body.next,requested);
  await expect(page.locator('#relPreviousDates')).toHaveText(`Next: ${last.body.next.since} to ${last.body.next.until}`);
  const posts = sent.filter(row => row.method === 'POST');
  assert.deepEqual(posts.map(row => row.body),batches.map(() => requested));
  assert.ok(posts.every(row => row.contentType === 'application/json'));
  assert.ok(sent.every(row => row.query.get('months') === '1'));
  assert.ok(sent.some(row => row.path === feedPath && row.query.has('cursor')));
  assert.deepEqual((await readFile(providerLog,'utf8')).trim().split('\n').map(Number),Array.from({length:10},(_,i) => i+1));
  assert.equal((await sql.query("SELECT count(*)::int AS n FROM releases WHERE user_id='browser-fixture' AND title LIKE 'Archive Fixture %'")).rows[0].n,10);
  await page.reload();
  await expect(oldCard).toBeVisible();
  await expect(page.locator('#relPreviousDates')).toHaveText(`Next: ${last.body.next.since} to ${last.body.next.until}`);
  assert.equal(sent.filter(row => row.method === 'POST').length,posts.length);
  assert.deepEqual(errors,[]);
});
