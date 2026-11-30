import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialChapterWindow } from '../initial-window';

const body = '<style>p{color:red}</style><section data-chapter="2" id="ch-2">A</section>'
  + '<section data-chapter="5" id="ch-5">B<section data-chapter="5">Nested</section></section>'
  + '<section data-chapter="9" id="ch-9">C</section>';

test('the initial continuous document hides every section except the target', () => {
  const result = initialChapterWindow(body, 5, 'continuous');
  assert.match(result, /<section data-chapter="2" id="ch-2" hidden>/);
  assert.match(result, /<section data-chapter="5" id="ch-5">/);
  assert.match(result, /<section data-chapter="9" id="ch-9" hidden>/);
  assert.match(result, /<section data-chapter="5">Nested/);
});

test('an unknown initial target falls back to the first readable section', () => {
  const result = initialChapterWindow(body, 3, 'continuous');
  assert.match(result, /<section data-chapter="2" id="ch-2">/);
  assert.match(result, /<section data-chapter="5" id="ch-5" hidden>/);
});

test('the initial paginated document includes only the target and its readable neighbors', () => {
  const result = initialChapterWindow(body, 2, 'paginated');
  assert.match(result, /<section data-chapter="2" id="ch-2">/);
  assert.match(result, /<section data-chapter="5" id="ch-5">/);
  assert.match(result, /<section data-chapter="9" id="ch-9" hidden>/);
});
