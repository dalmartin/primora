// Run: node --test shared/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromBase64, isResumeUpload, resumeMime, resumePath, sha256Hex, toBase64 } from './resumes.ts';

test('resume formats', () => {
  assert.equal(resumeMime('Me.PDF', ''), 'application/pdf');
  assert.equal(resumeMime('me.docx', 'application/octet-stream'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(resumeMime('x', 'application/pdf'), 'application/pdf');
  assert.equal(resumeMime('photo.png', 'image/png'), null);
  assert.equal(resumePath('u1', 'ab', 'application/pdf'), 'u1/ab.pdf');
});

test('resume slot vs cover letter / transcript', () => {
  // Greenhouse: the input's own id says it.
  assert.equal(isResumeUpload(['resume', 'Resume/CV Attach Dropbox'], 'a.pdf'), true);
  assert.equal(isResumeUpload(['cover_letter', 'Cover Letter Attach'], 'a.pdf'), false);
  // Nearest wins over a wrapper mentioning both.
  assert.equal(isResumeUpload(['', 'Unofficial transcript', 'Resume ... Unofficial transcript'], 'a.pdf'), false);
  assert.equal(isResumeUpload(['', 'Résumé', 'Résumé Cover letter'], 'a.pdf'), true);
  // One text with both: whichever comes first.
  assert.equal(isResumeUpload(['Upload your CV (cover letter optional)'], 'a.pdf'), true);
  // No clue anywhere: the file name decides.
  assert.equal(isResumeUpload(['', 'Attach'], 'Jane Doe Resume.pdf'), true);
  assert.equal(isResumeUpload(['', 'Attach'], 'Jane_Doe_Cover_Letter.pdf'), false);
  assert.equal(isResumeUpload([], 'transcript-fall.pdf'), false);
});

test('base64 round trip and hashing', async () => {
  const bytes = new Uint8Array(100000).map((_, i) => i % 251);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(
    await sha256Hex(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
