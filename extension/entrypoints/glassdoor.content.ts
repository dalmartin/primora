import { firstText } from '@/lib/detector';
import { cleanName, watchApplyClicks } from '@/lib/handoff';
import { urlPostingKey } from '../../shared/applications';

// Glassdoor "Easy Apply" hands off to Indeed Apply (see indeed.content.ts), which logs the
// submit. Here we only record which job the Easy Apply button was for. "Apply on employer
// site" goes to the company's own system; it's logged there if that's a supported one.
export default defineContentScript({
  matches: ['*://*.glassdoor.com/*', '*://*.glassdoor.ca/*', '*://*.glassdoor.co.uk/*'],
  runAt: 'document_idle',
  main() {
    watchApplyClicks(
      (label) => /easy apply/i.test(label),
      () => {
        const u = new URL(location.href);
        // The selected job's listing id: in the URL on job pages, on the title link in search.
        const titleLink = document.querySelector<HTMLAnchorElement>('a[data-test="job-title"][href*="jl="]');
        const jl = u.searchParams.get('jl') ?? (titleLink ? new URL(titleLink.href).searchParams.get('jl') : null);
        const role = firstText(['h1[id^="jd-job-title"]', '[data-test="job-title"]', '[class*="JobDetails_jobTitle"]', 'h1']);
        const company = cleanName(
          firstText(['[data-test="employer-name"]', '[class*="EmployerProfile_employerName"]', '[class*="EmployerProfile_profileContainer"] h4']),
        );
        if (!role && !company) return null;
        return {
          source: 'glassdoor',
          role,
          company,
          key: jl ? `glassdoor:${jl}` : urlPostingKey(`https://www.glassdoor.com/${company ?? ''}/${role ?? ''}`),
          url: jl ? `https://www.glassdoor.com/job-listing/index.htm?jl=${jl}` : location.href,
        };
      },
    );
  },
});
