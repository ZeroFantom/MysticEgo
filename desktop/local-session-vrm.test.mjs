import assert from 'node:assert/strict';
import {test} from 'node:test';
import {LocalVrmSelection, maxLocalVrmBytes, readLocalVrm} from './renderer/src/localSessionModel.ts';

function model(version = 'VRMC_vrm', extra = {}) {
  const json = {asset: {version: '2.0'}, extensionsUsed: [version], extensions: {[version]: {meta: {}}}, ...extra};
  const text = new TextEncoder().encode(JSON.stringify(json));
  const length = Math.ceil(text.byteLength / 4) * 4;
  const bytes = new Uint8Array(20 + length).fill(32);
  const header = new DataView(bytes.buffer);
  for (const [i, n] of [0x46546c67, 2, bytes.length, length, 0x4e4f534a].entries()) header.setUint32(i*4, n, true);
  bytes.set(text, 20);
  return new File([bytes], 'avatar.VRM');
}

test('session VRM accepts binary models of either generation and embedded textures', async () => {
  for (const version of ['VRM', 'VRMC_vrm']) {
    const file = model(version, {images: [{uri: 'data:image/png;base64,AAAA'}]});
    const blob = await readLocalVrm(file);
    assert.deepEqual(await blob.arrayBuffer(), await file.arrayBuffer());
  }
});

test('rejects external resources and malformed or oversized models before allocating a URL', async () => {
  for (const extra of [
    {images: [{uri:'https://outside.test/texture'}]}, {buffers:[{uri:'../resources.bin'}]},
    {extensions:{VRMC_vrm:{textures:[{uri:'blob:other'}]}}},
    {images:[{uri:'data:image/svg+xml;base64,AAAA'}]}, {extensions:{VRM:{},VRMC_vrm:{}}},
    {extensionsUsed:['KHR_lights_punctual']}, {asset:{version:'1.0'}}
  ]) await assert.rejects(readLocalVrm(model('VRMC_vrm', extra)));
  await assert.rejects(readLocalVrm(new File([new Uint8Array(32)], 'wrong.vrm')));
  let read = false;
  await assert.rejects(readLocalVrm({name:'large.vrm',size:maxLocalVrmBytes + 1,arrayBuffer:()=>{read = true;}}));
  assert.equal(read, false);
});

test('replacement and reset release their blob URLs and a rejected pick preserves the previous model', async () => {
  const selection = new LocalVrmSelection();
  await selection.choose(model());
  const first = selection.snapshot().url;
  assert.equal((await fetch(first)).ok, true);
  await selection.choose(model('VRM'));
  const second = selection.snapshot().url;
  assert.notEqual(first, second);
  await assert.rejects(fetch(first));
  await selection.choose(new File([], 'invalid.vrm'));
  assert.equal(selection.snapshot().url, second);
  assert.ok(selection.snapshot().error);
  selection.clear();
  assert.deepEqual(selection.snapshot(), {});
  await assert.rejects(fetch(second));
});

test('pending file cannot reappear after session cleanup or replace a newer pick', async () => {
  const selection = new LocalVrmSelection();
  const file = model();
  let finish;
  const delayed = {name:'old.vrm', size:file.size, arrayBuffer:()=>new Promise(resolve=>{finish=resolve;})};
  const first = selection.choose(delayed);
  selection.clear();
  finish(await file.arrayBuffer());
  await first;
  assert.deepEqual(selection.snapshot(), {});
  const second = selection.choose(delayed);
  await selection.choose(file);
  const current = selection.snapshot();
  finish(await file.arrayBuffer());
  await second;
  assert.equal(selection.snapshot(), current);
  selection.clear();
});
