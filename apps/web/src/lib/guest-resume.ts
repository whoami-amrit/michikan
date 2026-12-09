import type { ICreateResumeDtoInput, IResumeJson } from 'shared';

import { mergeDraftWithBlankDefaults } from '@/lib/resume-form';
import {
  getResumePdfFilename,
  renderEphemeralPreviewPdf,
  triggerPdfBlobDownload,
} from '@/lib/resume-pdf';

export const GUEST_RESUME_STORAGE_KEY = 'michikan-guest-resume';

export function saveGuestResume(draft: ICreateResumeDtoInput): void {
  try {
    localStorage.setItem(
      GUEST_RESUME_STORAGE_KEY,
      JSON.stringify({
        name: draft.name,
        json: draft.json,
      }),
    );
  } catch {
    return;
  }
}

export function loadGuestResume(): ICreateResumeDtoInput | null {
  try {
    const raw = localStorage.getItem(GUEST_RESUME_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);
    // FIXME: why not use resume json schema to validate here?
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      !('json' in parsed) ||
      typeof parsed.json !== 'object' ||
      parsed.json === null ||
      Array.isArray(parsed.json)
    ) {
      return null;
    }

    const name = 'name' in parsed && typeof parsed.name === 'string' ? parsed.name : undefined;

    return mergeDraftWithBlankDefaults(name, parsed.json);
  } catch {
    return null;
  }
}

export function clearGuestResume(): void {
  try {
    localStorage.removeItem(GUEST_RESUME_STORAGE_KEY);
  } catch {
    return;
  }
}

export function hasGuestResume(): boolean {
  return loadGuestResume() !== null;
}

export function getSampleGuestResume(): ICreateResumeDtoInput {
  return {
    name: 'Senior Full-Stack Engineer',
    json: {
      personalInfo: {
        name: 'Alex Rivera',
        email: 'alex.rivera@gmail.com',
        github: 'https://github.com/alexrivera',
        portfolio: 'https://alexrivera.dev',
        phone: '415-555-0194',
      },
      skills: [
        {
          category: 'Languages',
          skills: 'TypeScript, Python, Go, SQL',
        },
        {
          category: 'Frameworks & Tools',
          skills: 'React, Node.js, PostgreSQL, Docker, Leadership',
        },
      ],
      experience: [
        {
          title: 'Senior Software Engineer',
          company: 'Northstar Cloud',
          location: 'San Francisco, CA',
          startDate: '2022-04-15',
          endDate: '',
          highlights:
            'Utilized React and Node.js to rebuild the billing dashboard, cutting page load times by 42%.\nI designed an event-driven webhook pipeline processing 1.2M daily events with 99.98% delivery reliability\nMentored four junior engineers and standardized CI checks, reducing production regressions by 35%',
        },
        {
          title: 'Software Engineer',
          company: 'Loomis Analytics',
          location: 'Seattle, WA',
          startDate: '2020-01-15',
          endDate: '2022-03-15',
          highlights:
            'Built multi-tenant PostgreSQL reporting APIs serving 80+ enterprise customers with p95 latency under 120ms\nAutomated nightly schema migrations and backup verification across 12 regional clusters',
        },
      ],
      projects: [
        {
          title: 'Distributed Cache Project',
          url: 'https://github.com/alexrivera/dist-cache',
          technologies: 'Go, gRPC, Raft',
          highlights:
            'Implemented an in-memory key-value store with Raft consensus and consistent hashing across 5 nodes.\nBenchmarked read throughput at 140k ops/sec with sub-2ms tail latency under simulated node failures',
        },
      ],
      education: [
        {
          institution: 'University of Washington',
          degree: 'B.S.',
          field: 'Computer Science',
          graduationDate: '2019-06-15',
          specialRemark: 'GPA 3.8 / 4.0',
        },
      ],
      summary:
        'I am a full-stack engineer with 5+ years of experience building reliable web applications and distributed APIs.',
    },
  };
}

export function getGuestPdfFilename(resumeName?: string): string {
  return getResumePdfFilename(resumeName);
}

export async function downloadGuestResumePdf(
  json: IResumeJson,
  resumeName?: string,
): Promise<void> {
  const blob = await renderEphemeralPreviewPdf(json, 'guest');
  triggerPdfBlobDownload(blob, resumeName);
}
