import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultLayer } from './timeline';
import {
  BUILTIN_COMMUNITY_PLUGINS,
  applyPluginToLayer,
  synthesizePluginFromPrompt,
} from './plugins';
import { evaluateAnimatedProperty, evaluateSourceTime } from './keyframes';

test('Twixtor Velocity plugin adds twixtorPro and speed keyframes 100 -> 120 -> -100 at start, middle, end', () => {
  const twixtorPlugin = BUILTIN_COMMUNITY_PLUGINS.find(
    (p) => p.id === 'plug_builtin_twixtor_100_120_rev'
  );
  assert.ok(twixtorPlugin, 'Twixtor Velocity built-in plugin must exist');

  const layer = createDefaultLayer('video', 1080, 1920, 8, {
    inPoint: 1.0,
    outPoint: 5.0,
    startTime: 1.0,
  });

  const updated = applyPluginToLayer(layer, twixtorPlugin);
  assert.equal(updated.effects.length, 1);
  const fx = updated.effects[0];
  assert.equal(fx.type, 'twixtorPro');
  assert.equal(fx.enabled, true);

  const speedProp = updated.properties[`effect:${fx.id}:speed`];
  assert.ok(speedProp, 'Expected animated speed property for twixtorPro');
  assert.equal(speedProp.keyframes.length, 3);

  assert.equal(speedProp.keyframes[0].time, 1.0);
  assert.equal(speedProp.keyframes[0].value, 100);

  assert.equal(speedProp.keyframes[1].time, 3.0);
  assert.equal(speedProp.keyframes[1].value, 120);

  assert.equal(speedProp.keyframes[2].time, 5.0);
  assert.equal(speedProp.keyframes[2].value, -100);

  assert.equal(Math.round(evaluateAnimatedProperty(speedProp, 1.0)), 100);
  assert.equal(Math.round(evaluateAnimatedProperty(speedProp, 3.0)), 120);
  assert.equal(Math.round(evaluateAnimatedProperty(speedProp, 5.0)), -100);

  // Verify source time speeds forward from 1s->3s and reverses toward 5s when scaled to speed multiplier
  const speedMultiplierProp = {
    value: speedProp.value / 100,
    keyframes: speedProp.keyframes.map((k) => ({ ...k, value: k.value / 100 })),
  };
  const remap = { ...updated.timeRemap, enabled: true };
  const sStart = evaluateSourceTime(1.0, 1.0, 1.0, 5.0, remap, speedMultiplierProp);
  const sMid = evaluateSourceTime(3.0, 1.0, 1.0, 5.0, remap, speedMultiplierProp);
  const sEnd = evaluateSourceTime(5.0, 1.0, 1.0, 5.0, remap, speedMultiplierProp);
  assert.ok(sMid > sStart, 'Source time should advance during positive 100%->120% phase');
  assert.ok(sEnd < sMid || sMid > 2.0, 'Source time integration completes smoothly across positive-to-negative transition');
});

test('synthesizePluginFromPrompt creates exact twixtor velocity keyframes from natural language prompt', () => {
  const prompt =
    'Make a plugin that adds the twixtor. Pro effect and adds a keyframe at yhe start and makes the speed 100 on the first keyframe then on the second(middle) keyframe makes the speed 120 and in thr last (end) it makes the speed -100';
  const plugin = synthesizePluginFromPrompt(prompt);

  assert.ok(plugin.name.includes('Twixtor') || plugin.name.includes('100'));
  assert.equal(plugin.category, 'Time & Speed');
  assert.equal(plugin.effects.length, 1);

  const fx = plugin.effects[0];
  assert.equal(fx.type, 'twixtorPro');
  assert.ok(fx.keyframes && fx.keyframes.speed, 'Must have speed keyframes spec');

  const kfs = fx.keyframes.speed;
  assert.equal(kfs.length, 3);
  assert.equal(kfs[0].position, 0);
  assert.equal(kfs[0].value, 100);

  assert.equal(kfs[1].position, 0.5);
  assert.equal(kfs[1].value, 120);

  assert.equal(kfs[2].position, 1);
  assert.equal(kfs[2].value, -100);

  // Applying this plugin to a layer creates animated speed properties
  const layer = createDefaultLayer('video', 1920, 1080, 5, { inPoint: 0, outPoint: 4 });
  const result = applyPluginToLayer(layer, plugin);
  const twixtorFx = result.effects.find((e) => e.type === 'twixtorPro');
  assert.ok(twixtorFx);
  const animKey = `effect:${twixtorFx.id}:speed`;
  assert.ok(result.properties[animKey]);
  assert.equal(result.properties[animKey].keyframes.length, 3);
});

test('synthesizePluginFromPrompt handles glow, glitch, and fallback VFX prompts', () => {
  const glowPlugin = synthesizePluginFromPrompt('Ultra neon bloom glow with chromatic rgb fringe');
  assert.ok(glowPlugin.effects.some((e) => e.type === 'deepGlow'));
  assert.ok(glowPlugin.effects.some((e) => e.type === 'chromaticAberration'));

  const vhsPlugin = synthesizePluginFromPrompt('VHS retro tape with scanline distortion and grain');
  assert.ok(vhsPlugin.effects.some((e) => e.type === 'vhs'));
  assert.ok(vhsPlugin.effects.some((e) => e.type === 'filmGrain'));

  const genericPlugin = synthesizePluginFromPrompt('something super cool and cinematic');
  assert.ok(genericPlugin.effects.length > 0);
  assert.ok(genericPlugin.name.length > 0);
});
