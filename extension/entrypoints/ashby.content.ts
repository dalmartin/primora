import { runDetector } from '@/lib/detector';

// jobs.ashbyhq.com, hosted or embedded in a company career page.
export default defineContentScript({
  matches: ['*://jobs.ashbyhq.com/*'],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    runDetector({
      ats: 'ashby',
      strongSuccessText: /your application was successfully submitted/i,
      // Companies can rewrite the thank-you text, so after a seen submit accept the
      // common phrasings, or the form being replaced by anything at all.
      successTextAfterSubmit:
        /thank(s| you) for (applying|your application|submitting)|application (has been |was )?(successfully )?(submitted|received)|received your application|we.ll be in touch|we will be in touch/i,
      formGoneMeansSuccess: true,
    });
  },
});
