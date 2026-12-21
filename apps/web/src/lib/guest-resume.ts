import { DraftResumeJsonSchema, type ICreateResumeDtoInput } from 'shared';

import { mergeDraftWithBlankDefaults } from '@/lib/resume-form';
import { readLocalStorageJson, removeLocalStorageItem, writeLocalStorageJson } from '@/lib/utils';

const GUEST_RESUME_STORAGE_KEY = 'michikan-guest-resume';

export function saveGuestResume(draft: ICreateResumeDtoInput): void {
  writeLocalStorageJson(GUEST_RESUME_STORAGE_KEY, {
    name: draft.name,
    json: draft.json,
  });
}

export function loadGuestResume(): ICreateResumeDtoInput | null {
  const parsed = readLocalStorageJson(GUEST_RESUME_STORAGE_KEY);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !('json' in parsed)
  ) {
    return null;
  }

  const validatedJson = DraftResumeJsonSchema.safeParse(parsed.json);
  if (!validatedJson.success) {
    return null;
  }

  const name = 'name' in parsed && typeof parsed.name === 'string' ? parsed.name : undefined;

  return mergeDraftWithBlankDefaults(name, validatedJson.data);
}

export function clearGuestResume(): void {
  removeLocalStorageItem(GUEST_RESUME_STORAGE_KEY);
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
