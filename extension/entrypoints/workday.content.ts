import { runDetector } from '@/lib/detector';

// Workday career sites: <tenant>.wdN.myworkdayjobs.com and wdN.myworkdaysite.com/recruiting/<tenant>.
// The apply flow is a multi-step SPA under .../job/<location>/<Role>_<ReqId>/apply/...; the
// last step's button is "Submit", and the next screen says the application was submitted.
// Only that button arms the detector: "Save and Continue" and the sign-in form don't.
export default defineContentScript({
  matches: ['*://*.myworkdayjobs.com/*', '*://*.myworkdaysite.com/*'],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    runDetector({
      ats: 'workday',
      isSubmitControl: (_el, label) => /^submit( application)?$/i.test(label),
      armOnFormSubmit: false,
      successTextAfterSubmit:
        /application (has been |was )?(successfully )?submitted|thank(s| you) for (applying|your application)|successfully applied|received your application|congratulations/i,
    });
  },
});
