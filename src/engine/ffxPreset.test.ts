import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFFXFile,
  parseFfxFile,
  scanAsciiMatchTokens,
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

function tdmn(name: string): Uint8Array {
  const b = new Uint8Array(40);
  b.set(asciiBytes(name));
  return chunk('tdmn', b);
}

// Real AE ldat record: int32 tick, uint32 timeScale, flags, then float64 value at +16
function aeKeyframe(tick: number, scale: number, vals: number[]): Uint8Array {
  const b = new Uint8Array(48);
  const dv = new DataView(b.buffer);
  dv.setInt32(0, tick, false);
  dv.setUint32(4, scale, false);
  vals.forEach((v, i) => dv.setFloat64(16 + i * 8, v, false));
  return b;
}

function prop(name: string, vals: number[], kfs?: Uint8Array[]): Uint8Array {
  const children = [
    tdmn(name),
    chunk('tdb4', new Uint8Array(128)),
    chunk('cdat', f64s([...vals, ...new Array(8 - vals.length).fill(0)])),
  ];
  if (kfs) {
    children.push(
      listChunk('list', [
        chunk('lhd3', concatBytes([u32be(0), u32be(kfs.length), u32be(48)])),
        chunk('ldat', concatBytes(kfs)),
      ])
    );
  }
  return listChunk('tdbs', children);
}

function fafx(children: Uint8Array[]): ArrayBuffer {
  const inner = concatBytes([asciiBytes('FaFX'), chunk('head', new Uint8Array(16)), ...children]);
  const full = concatBytes([asciiBytes('RIFX'), u32be(inner.byteLength), inner]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength) as ArrayBuffer;
}

test('parseFfxFile imports a real-layout FaFX preset with correct effect params and keyframes', async () => {
  let alerted = false;
  const g = globalThis as { alert?: () => void };
  const prevAlert = g.alert;
  g.alert = () => {
    alerted = true;
  };
  try {
    const buf = fafx([
      listChunk('tdgp', [
        tdmn('ADBE Effect Parade'),
        listChunk('tdgp', [
          tdmn('ADBE Glo2'),
          prop('ADBE Glo2-0001', [50]),
          prop('ADBE Glo2-0002', [20]),
          prop('ADBE Glo2-0003', [1.5]),
        ]),
      ]),
      listChunk('tdgp', [
        tdmn('ADBE Transform Group'),
        prop('ADBE Position', [960, 540], [aeKeyframe(0, 600, [960, 540]), aeKeyframe(300, 600, [1000, 500])]),
        prop('ADBE Opacity', [100], [aeKeyframe(0, 600, [0]), aeKeyframe(300, 600, [100])]),
      ]),
    ]);
    const preset = await parseFfxFile(new File([buf], 'Glow Pop.ffx'));

    assert.equal(alerted, false);
    assert.equal(preset.name, 'Glow Pop');
    const glow = preset.effects.find((e) => e.type === 'advancedGlow');
    assert.ok(glow);
    assert.deepEqual(
      [glow.params.threshold, glow.params.radius, glow.params.intensity],
      [50, 20, 1.5]
    );
    // Position is stored as deltas from the first keyframe, at 300/600 = 0.5s
    assert.deepEqual(preset.propertyKeyframes.posX?.map((k) => [k.timeOffset, k.value]), [[0, 0], [0.5, 40]]);
    assert.deepEqual(preset.propertyKeyframes.posY?.map((k) => [k.timeOffset, k.value]), [[0, 0], [0.5, -40]]);
    assert.deepEqual(preset.propertyKeyframes.opacity?.map((k) => [k.timeOffset, k.value]), [[0, 0], [0.5, 100]]);
  } finally {
    g.alert = prevAlert;
  }
});

test('parseFfxFile rejects empty, non-ffx and unsupported files with readable errors', async () => {
  await assert.rejects(() => parseFfxFile(new File([], 'a.ffx')), /is empty/);
  await assert.rejects(
    () => parseFfxFile(new File([new Uint8Array(14).fill(7)], 'b.ffx')),
    /not a valid \.ffx preset/
  );
  const unknown = fafx([listChunk('tdgp', [tdmn('ADBE Something Unknown')])]);
  await assert.rejects(
    () => parseFfxFile(new File([unknown], 'c.ffx')),
    /no effects or animated properties/
  );
});

test('scanAsciiMatchTokens does not glue neighbouring chunk ids onto match names', () => {
  const bytes = concatBytes([asciiBytes('S_Shake'), new Uint8Array([0]), asciiBytes('cdat')]);
  const tokens = scanAsciiMatchTokens(bytes);
  assert.ok(tokens.includes('S_Shake'));
  assert.ok(!tokens.some((t) => t.includes('cdat')));
});
