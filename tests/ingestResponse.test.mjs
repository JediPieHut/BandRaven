import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src = readFileSync(new URL('../br/api.js',import.meta.url),'utf8');
function client(fetch){const window={};vm.runInNewContext(src,{window,fetch});return window.API;}
for(const method of ['ingestArtists','ingestLabels']) test(`${method} requires a confirmed write`,async()=>{
  for(const [status,body] of [[401,'{}'],[500,'{"ok":true,"added":1}'],[200,'{}'],[200,'not JSON'],[200,'{"ok":true,"added":-1}']]){
    const result=await client(async()=>new Response(body,{status}))[method](['Night Relay']);
    assert.equal(result.ok,false);assert.ok(result.error);
  }
  for(const added of [0,1]) assert.equal((await client(async()=>Response.json({ok:true,added}))[method](['Night Relay'])).added,added);
});
test('artist discography is scoped before limiting results and propagates outages',async()=>{
  let path;const api=client(async url=>{path=url;return Response.json({releases:[]});});
  await api.getArtistReleases('x/y');assert.equal(path,'/library/artists/x%2Fy/releases');
  await assert.rejects(client(async()=>new Response('{}',{status:503})).getArtistReleases('x'));
});
