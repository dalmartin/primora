import { firstText, runDetector } from '@/lib/detector';

// Eightfold career sites: <company>.eightfold.ai/careers?pid=<id> (or /careers/job/<id>).
// The apply form opens over the job page, so a vanished form is not a success signal here
// (closing the form looks the same); only the thank-you text after a seen submit counts.
export default defineContentScript({
  matches: ['*://*.eightfold.ai/*'],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    runDetector({
      ats: 'eightfold',
      successTextAfterSubmit:
        /thank(s| you) for (applying|your application)|application (has been |was )?(successfully )?(submitted|received|sent)|received your application|successfully applied|you.ve (successfully )?applied|you have (successfully )?applied/i,
      // The job title shows above the form; read it before the form is replaced.
      scrapeRole: () => firstText(['[class*="position-title"]', '[data-test-id="position-title"]', 'h1']),
    });
  },
});
