import { firstText, runDetector } from '@/lib/detector';
import { cleanName, takeHandoff, watchApplyClicks } from '@/lib/handoff';

// Indeed Apply (smartapply.indeed.com) runs Indeed's own "Apply now" and Glassdoor's
// "Easy Apply". It ends on .../form/post-apply ("Your application has been submitted!").
// On indeed.com job pages we only record which job the apply button belongs to.
export default defineContentScript({
  matches: ['*://*.indeed.com/*'],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    if (location.hostname === 'smartapply.indeed.com') {
      runDetector({
        ats: 'indeed',
        isConfirmationUrl: (url) => /\/post-apply/.test(url.pathname),
        strongSuccessText: /your application has been submitted/i,
        successTextAfterSubmit: /application (has been |was )?(successfully )?(submitted|sent)|thank(s| you) for applying/i,
        context: async () => {
          const h = await takeHandoff();
          const jk = new URL(location.href).searchParams.get('jk');
          // No job id anywhere: a one-off key, so two such applications don't merge as duplicates.
          return { ...h, key: h?.key ?? (jk ? `indeed:${jk}` : `indeed:unknown:${Date.now()}`) };
        },
      });
      return;
    }
    watchApplyClicks(
      (label, el) => el.id === 'indeedApplyButton' || /^(apply now|easily apply|apply with indeed)$/i.test(label),
      () => {
        const u = new URL(location.href);
        const jk = u.searchParams.get('jk') ?? u.searchParams.get('vjk');
        const role = firstText([
          '[data-testid="jobsearch-JobInfoHeader-title"]',
          '.jobsearch-JobInfoHeader-title',
          'h2[data-testid="simpler-jobTitle"]',
          'h1',
        ])?.replace(/\s*-\s*job post$/i, '');
        const company = cleanName(
          firstText(['[data-testid="inlineHeader-companyName"]', '[data-company-name="true"]', '[data-testid="jobsearch-CompanyInfoContainer"] a']),
        );
        return {
          source: 'indeed',
          role: role ?? null,
          company,
          key: jk ? `indeed:${jk}` : null,
          url: jk ? `https://www.indeed.com/viewjob?jk=${jk}` : location.href,
        };
      },
    );
  },
});
