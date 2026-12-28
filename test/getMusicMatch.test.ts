import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findFile, libraryQueries } from '../src/lib/getMusicMatch';

const file = { name: '03 - Band - My Song', folder: 'Some Album (2001)', ext: 'flac', size: 500 };

test('the library is searched without the track number, then by title and folder', () => {
  assert.deepEqual(libraryQueries(file, 'band my song'), ['band my song', 'Band My Song', 'My Song', 'Some Album 2001']);
});

test('a title that is only a number is kept', () => {
  assert.ok(libraryQueries({ ...file, name: '1979' }, 'pumpkins').includes('1979'));
  assert.ok(libraryQueries({ ...file, name: '22' }, 'taylor').includes('22'));
});

test('only the same file counts, not another copy of the song', () => {
  const songs = [
    { id: 'mp3', size: 500, suffix: 'mp3' },
    { id: 'other', size: 499, suffix: 'flac' },
    { id: 'it', size: 500, suffix: 'FLAC' },
  ];
  assert.equal(findFile(songs, file)?.id, 'it');
  assert.equal(findFile(songs.slice(0, 2), file), undefined);
  assert.equal(findFile([{ size: 0, suffix: 'flac' }], { ...file, size: 0 }), undefined);
});
