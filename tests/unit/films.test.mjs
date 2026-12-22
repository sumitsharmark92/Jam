import test from 'node:test';
import assert from 'node:assert/strict';
import { filmTitle, toVtt } from '../../src/engine/copies.js';

test('film names lose the clutter that files carry', () => {
  for (const [file, name] of [
    ['Sholay.1975.1080p.BluRay.x264.mkv', 'Sholay (1975)'], ['Three_Idiots_2009_720p_WEBRip.mp4', 'Three Idiots (2009)'], ['Inception (2010) [2160p] UHD.mp4', 'Inception (2010)'],
    ['our wedding.mp4', 'our wedding'], ['2001 A Space Odyssey.mp4', '2001 A Space Odyssey'], ['Blade.Runner.2049.2017.1080p.mkv', 'Blade Runner 2049 (2017)'], ['1917.mp4', '1917'], ['.mp4', 'A film'],
  ]) assert.equal(filmTitle(file), name, file);
});
test('subtitles: .srt becomes what browsers read, .vtt stays as it is', () => {
  const vtt = toVtt('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nKitne aadmi the?\r\n\r\n2\r\n1:00:04,000 --> 1:00:05,250\r\nDo.');
  assert.ok(vtt.startsWith('WEBVTT\n\n1\n00:00:01.500 --> 00:00:03.000\nKitne aadmi the?'));
  assert.ok(vtt.includes('1:00:04.000 --> 1:00:05.250'));
  assert.equal(toVtt('WEBVTT\n\nx'), 'WEBVTT\n\nx');
});
