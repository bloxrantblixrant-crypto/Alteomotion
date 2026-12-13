import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFFXFile,
  convertParsedFFXToPreset,
  type ParsedFFX,
} from './ffxPreset';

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

test('parseFFXFile throws on invalid header', async () => {
  const fakeFile = new File([new Uint8Array([1, 2, 3, 4])], 'test.ffx');
  await assert.rejects(
    async () => {
      await parseFFXFile(fakeFile);
    },
    /Invalid \.ffx header/
  );
});

test('parseFFXFile parses valid RIFX Egg! container with transforms and third-party effect', async () => {
  // Construct RIFX chunks
  // Group: ADBE Transform Group
  const transformTdgp = listChunk('tdgp', [
    chunk('tdmn', asciiBytes('ADBE Transform Group\0')),
  ]);

  // Position property with static double values
  const posTdbs = listChunk('tdbs', [
    chunk('tdmn', asciiBytes('ADBE Position\0')),
    chunk('cdat', f64s([960, 540])),
  ]);

  // Scale property
  const scaleTdbs = listChunk('tdbs', [
    chunk('tdmn', asciiBytes('ADBE Scale\0')),
    chunk('cdat', f64s([115, 115])),
  ]);

  // Group: Effect Parade
  const effectParadeTdgp = listChunk('tdgp', [
    chunk('tdmn', asciiBytes('ADBE Effect Parade\0')),
  ]);

  // Third-party effect: S_Shake
  const shakeTdbs = listChunk('tdbs', [
    chunk('tdmn', asciiBytes('S_Shake\0')),
    chunk('cdat', f64s([2.5])),
  ]);

  const ffxBuffer = riffEgg([
    transformTdgp,
    posTdbs,
    scaleTdbs,
    effectParadeTdgp,
    shakeTdbs,
  ]);

  const file = new File([ffxBuffer], 'ShakeTest.ffx');
  const parsed = await parseFFXFile(file);

  assert.equal(parsed.version, 'Egg!');
  assert.equal(parsed.effects.length, 1);
  assert.equal(parsed.effects[0].matchName, 'S_Shake');
  assert.equal(parsed.effects[0].isThirdParty, true);
  assert.ok(parsed.warnings.some((w) => w.includes('S_Shake')));

  // Check transforms
  const posProp = parsed.transforms.find((t) => t.matchName === 'ADBE Position');
  assert.ok(posProp);
  assert.deepEqual(posProp.staticValues, [960, 540]);

  const scaleProp = parsed.transforms.find((t) => t.matchName === 'ADBE Scale');
  assert.ok(scaleProp);
  assert.deepEqual(scaleProp.staticValues, [115, 115]);

  // Convert to preset
  const preset = convertParsedFFXToPreset(parsed, 'ShakeTest.ffx');
  assert.equal(preset.name, 'ShakeTest');
  assert.equal(preset.category, 'Imported');
  assert.ok(preset.thirdPartyPlugins?.includes('S_Shake'));
  assert.ok(preset.effects.some((e) => e.sourceMatchName === 'S_Shake'));
});
