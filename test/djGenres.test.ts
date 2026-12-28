import assert from 'node:assert/strict';
import { test } from 'node:test';

import { familyOf, genreChips, inChip } from '@/lib/djGenres';

test('junk goes, spellings join and relatives share a chip', () => {
  const chips = genreChips([
    { value: 'Music', songCount: 900 },
    { value: 'Raw Hardstyle', songCount: 5 },
    { value: 'Hardstyle;Frenchcore', songCount: 10 },
    { value: 'hip hop', songCount: 3 },
    { value: 'Hip-Hop', songCount: 4 },
  ]);
  assert.deepEqual(chips.map((c) => [c.name, c.count]), [['Hardstyle', 15], ['Hardcore', 10], ['Hip-Hop', 7]]);
  assert.ok(inChip(['Euphoric Hardstyle'], 'Hardstyle'));
  assert.equal(familyOf('post-hardcore'), 'Punk');
  assert.equal(familyOf('shoegaze'), 'Shoegaze');
});
