/**
 * The per-block track line: it names what was served, or says none, and it
 * cannot quietly absorb a name it does not know.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeclaredTracks, RND_TRACKS, trackLine } from './tracks.js';

test('the five tracks are the five the document names', () => {
  assert.deepEqual([...RND_TRACKS], [
    'native-intelligence',
    'causal-intelligence',
    'continual-intelligence',
    'scientific-discovery',
    'recursive-self-improvement',
  ]);
});

test('a block that served nothing says none, without softening', () => {
  assert.equal(trackLine(parseDeclaredTracks(undefined).tracks), 'tracks served: none of the five R&D tracks');
  assert.equal(trackLine(parseDeclaredTracks('').tracks), 'tracks served: none of the five R&D tracks');
});

test('a declared track is named, duplicates collapse, and an unknown name is reported rather than dropped', () => {
  const declared = parseDeclaredTracks(' Continual-Intelligence, continual-intelligence, native-intelligence ');
  assert.deepEqual(declared.tracks, ['continual-intelligence', 'native-intelligence']);
  assert.deepEqual(declared.unknown, []);
  assert.equal(trackLine(declared.tracks), 'tracks served: continual-intelligence, native-intelligence');

  const bad = parseDeclaredTracks('continual-intelligence, everything');
  assert.deepEqual(bad.tracks, ['continual-intelligence']);
  assert.deepEqual(bad.unknown, ['everything'], 'an unrecognised name is visible, not swallowed');
});
