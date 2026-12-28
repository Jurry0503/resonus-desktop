import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorReport, redact } from '@/lib/errorReport';

test('a report keeps the login out', () => {
  const url = 'http://me:secret@music.example/rest/ping?u=me&t=abc&s=def&v=1.16.1';
  assert.equal(redact(url), 'http://…@music.example/rest/ping?u=…&t=…&s=…&v=1.16.1');
  const report = errorReport('Resonus 1', 'android 14', new Error(`failed ${url}`), '  in Home');
  assert.ok(!report.includes('secret') && !report.includes('abc'));
  assert.match(report, /in Home/);
});
