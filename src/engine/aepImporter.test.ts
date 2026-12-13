import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAepBufferOrText } from './aepImporter';

function asciiBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function u32be(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function chunk(id: string, payload: Uint8Array): Uint8Array {
  const pad = payload.byteLength % 2 === 1 ? new Uint8Array([0]) : new Uint8Array(0);
  return concatBytes([asciiBytes(id.padEnd(4, ' ').slice(0, 4)), u32be(payload.byteLength), payload, pad]);
}

function listChunk(listType: string, children: Uint8Array[]): Uint8Array {
  const inner = concatBytes(children);
  const payload = concatBytes([asciiBytes(listType.padEnd(4, ' ').slice(0, 4)), inner]);
  return chunk('LIST', payload);
}

function riffEgg(children: Uint8Array[]): ArrayBuffer {
  const inner = concatBytes(children);
  const payload = concatBytes([asciiBytes('Egg!'), inner]);
  const full = concatBytes([asciiBytes('RIFX'), u32be(payload.byteLength), payload]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength) as ArrayBuffer;
}

function f64s(vals: number[]): Uint8Array {
  const b = new Uint8Array(vals.length * 8);
  const dv = new DataView(b.buffer);
  vals.forEach((v, i) => dv.setFloat64(i * 8, v, false));
  return b;
}

function buildFloat64LdatList(keyframes: Array<{ time: number; values: number[] }>): Uint8Array {
  const dim = keyframes[0]?.values.length || 1;
  const itemSize = 8 + dim * 8 + 8; // t(8) + vals(dim*8) + flags(8)
  const lhd3 = new Uint8Array(8);
  const lhdDv = new DataView(lhd3.buffer);
  lhdDv.setUint32(0, keyframes.length, false);
  lhdDv.setUint32(4, itemSize, false);

  const ldat = new Uint8Array(keyframes.length * itemSize);
  const dv = new DataView(ldat.buffer);
  keyframes.forEach((kf, idx) => {
    const base = idx * itemSize;
    dv.setFloat64(base, kf.time, false);
    kf.values.forEach((v, d) => dv.setFloat64(base + 8 + d * 8, v, false));
    ldat[base + 8 + dim * 8] = 0; // easyEase
  });

  return listChunk('list', [chunk('lhd3', lhd3), chunk('ldat', ldat)]);
}

test('imports binary RIFX Egg! .aep with 3D layer, camera, keyframes, effects, and footage placeholder', () => {
  // Comp CDta (152 bytes BE): timeScale=30000, dur=150000 (5s), fps=60, w=1080, h=1920
  const cdta = new Uint8Array(152);
  const cdtaDv = new DataView(cdta.buffer);
  cdtaDv.setUint32(4, 30000, false);
  cdtaDv.setUint32(40, 150000, false);
  cdtaDv.setUint16(120, 60, false);
  cdtaDv.setUint16(140, 1080, false);
  cdtaDv.setUint16(142, 1920, false);

  // Layer 1 (Text + 3D): id=1, in=0, dur=120000 (4s), flags=0x20001 (visible + 3D), kind=3 (Text)
  const ldtaText = new Uint8Array(124);
  const ldTextDv = new DataView(ldtaText.buffer);
  ldTextDv.setUint32(0, 1, false);
  ldTextDv.setInt32(20, 0, false);
  ldTextDv.setInt32(28, 120000, false);
  ldTextDv.setUint32(52, 0x20001, false);
  ldtaText[63] = 3;

  const textLayer = listChunk('Layr', [
    chunk('ldta', ldtaText),
    chunk('Utf8', asciiBytes('Hero Title 3D')),
    listChunk('tdbs', [
      chunk('tdmn', asciiBytes('ADBE Position')),
      chunk('cdat', f64s([540, 960, -180])),
      buildFloat64LdatList([
        { time: 0.5, values: [540, 960, -180] },
        { time: 2.0, values: [540, 820, 220] },
      ]),
    ]),
    listChunk('tdbs', [
      chunk('tdmn', asciiBytes('ADBE Rotate X')),
      chunk('cdat', f64s([28.5])),
    ]),
    listChunk('tdbs', [
      chunk('tdmn', asciiBytes('ADBE Gaussian Blur 2')),
      chunk('cdat', f64s([24])),
    ]),
    listChunk('tdbs', [
      chunk('tdmn', asciiBytes('ADBE Text Document')),
      chunk('Utf8', asciiBytes('ALTEO 3D')),
    ]),
  ]);

  // Camera Layer: id=2, kind=2 (Camera), Rotate Y = 32 deg
  const ldtaCam = new Uint8Array(124);
  const ldCamDv = new DataView(ldtaCam.buffer);
  ldCamDv.setUint32(0, 2, false);
  ldCamDv.setUint32(52, 0x01, false);
  ldtaCam[63] = 2;

  const camLayer = listChunk('Layr', [
    chunk('ldta', ldtaCam),
    chunk('Utf8', asciiBytes('Camera 1')),
    listChunk('tdbs', [
      chunk('tdmn', asciiBytes('ADBE Rotate Y')),
      chunk('cdat', f64s([32])),
    ]),
  ]);

  // Footage Item (external mp4)
  const idtaFootage = new Uint8Array(24);
  const idFtDv = new DataView(idtaFootage.buffer);
  idFtDv.setUint16(0, 7, false);
  idFtDv.setUint32(16, 42, false);

  const footageItem = listChunk('Item', [
    chunk('idta', idtaFootage),
    chunk('Utf8', asciiBytes('BrollClip.mp4')),
    chunk('alas', asciiBytes(JSON.stringify({ fullpath: '/Users/editor/Footage/BrollClip.mp4' }))),
  ]);

  // Footage Layer in Comp referencing sourceItemId=42
  const ldtaVid = new Uint8Array(124);
  const ldVidDv = new DataView(ldtaVid.buffer);
  ldVidDv.setUint32(0, 3, false);
  ldVidDv.setInt32(20, 0, false);
  ldVidDv.setInt32(28, 150000, false);
  ldVidDv.setUint32(52, 0x01, false);
  ldVidDv.setUint32(64, 42, false);

  const vidLayer = listChunk('Layr', [
    chunk('ldta', ldtaVid),
    chunk('Utf8', asciiBytes('BrollClip.mp4')),
  ]);

  const idtaComp = new Uint8Array(24);
  const idCmpDv = new DataView(idtaComp.buffer);
  idCmpDv.setUint16(0, 4, false);
  idCmpDv.setUint32(16, 10, false);

  const compItem = listChunk('Item', [
    chunk('idta', idtaComp),
    chunk('Utf8', asciiBytes('Main Edit 3D')),
    chunk('CDta', cdta),
    textLayer,
    camLayer,
    vidLayer,
  ]);

  const buf = riffEgg([listChunk('Fold', [footageItem, compItem])]);
  const res = parseAepBufferOrText(buf, 'Main_Edit.aep');

  assert.equal(res.stats.format, 'aep-binary');
  assert.equal(res.stats.compCount, 1);
  assert.equal(res.project.composition.width, 1080);
  assert.equal(res.project.composition.height, 1920);
  assert.equal(res.project.composition.fps, 60);
  assert.equal(res.project.composition.resolutionPreset, 'vertical_9_16');
  assert.equal(res.stats.hasCamera3D, true);
  assert.equal(res.project.composition.camera.rotY?.value, 32);

  // Text layer imported with 3D flag, Z keyframes, Rotate X, Blur effect, and text content
  const importedText = res.project.composition.layers.find((l) => l.name === 'Hero Title 3D');
  assert.ok(importedText);
  assert.equal(importedText.is3D, true);
  assert.equal(importedText.type, 'text');
  assert.equal(importedText.text?.content, 'ALTEO 3D');
  assert.equal(importedText.properties.posZ?.keyframes.length, 2);
  assert.equal(importedText.properties.posZ?.keyframes[0].value, -180);
  assert.equal(importedText.properties.posZ?.keyframes[1].value, 220);
  assert.equal(importedText.properties.rotateX?.value, 28.5);
  assert.ok(importedText.effects.some((e) => e.type === 'gaussianBlur'));

  // Missing external footage created clean placeholder and populated project.mediaIds
  assert.equal(res.missingMediaPlaceholders.length, 1);
  assert.equal(res.missingMediaPlaceholders[0].name, 'BrollClip.mp4');
  assert.equal(res.missingMediaPlaceholders[0].missing, true);
  assert.equal(res.project.mediaIds.length, 1);
});

test('imports XML .aepx project with 3D layer and effects', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<AfterEffectsProject>
  <Fold>
    <Item itemType="comp" name="XML 3D Scene">
      <CDta width="1920" height="1080" fps="24" duration="6" bgColor="#0b101b" />
      <Layr name="Card Front">
        <ldta layerId="11" inPoint="0" outPoint="6" is3D="true" visible="true" />
        <tdbs>
          <tdmn>ADBE Rotate Y</tdmn>
          <cdat bdata="4046800000000000" />
        </tdbs>
        <tdbs>
          <tdmn>ADBE Glow2</tdmn>
          <cdat bdata="4050000000000000" />
        </tdbs>
      </Layr>
    </Item>
  </Fold>
</AfterEffectsProject>`;

  const res = parseAepBufferOrText(xml, 'Scene.aepx');
  assert.equal(res.stats.format, 'aepx-xml');
  assert.equal(res.project.composition.width, 1920);
  assert.equal(res.project.composition.height, 1080);
  assert.equal(res.project.composition.fps, 24);
  assert.equal(res.project.composition.resolutionPreset, '1080p');
  assert.equal(res.project.composition.layers.length, 1);

  const card = res.project.composition.layers[0];
  assert.equal(card.name, 'Card Front');
  assert.equal(card.is3D, true);
  assert.equal(card.properties.rotateY.value, 45);
  assert.ok(card.effects.some((e) => e.type === 'advancedGlow' || e.type === 'glow'));
});
