---
title: "How Michikan Analyses Your Resume"
description: "A walkthrough of Michikan's live editor linter, 0-100 analysis score, severity filters, and click-to-jump fixes in v1.0."
date: 2026-11-26
tags: ["Resume Analysis", "Linter", "Resumes", "v1.0"]
---

Most AI resume feedback shares the same flaw: you paste in a draft and get back a wall of polite paragraphs, generic advice to "quantify your impact," and rewritten bullets that no longer sound like your actual work.

When I rebuilt resume analysis in [Michikan](https://www.michikan.dev/), I wanted the opposite. Feedback should tell you what is wrong, point to the exact line, explain how to fix it in a few words, and get out of the way.

Here is how the analysis feature works in the app today, from instant checks while you type to the full 0-100 report.

---

## Live warnings while you type

You do not have to run an AI check just to catch mechanical habits. As you edit your resume in Michikan, a built-in linter runs locally in your browser and prints amber warnings right below the field or bullet line that triggered them.

Because this runs locally, it is instant and never uses any of your AI analysis runs. It checks 16 common resume slips across your bullets, summary, contact email, and skills:

- Personal pronouns like "I", "me", "my", "we", or "our" inside your summary or experience bullets.
- Trailing periods at the end of bullet points.
- Shorthand symbols like `&` or `/` between words instead of writing them out.
- Spelled-out quantities like "five" or "twenty" that scan faster as digits.
- Weak opening verbs (such as "Helped", "Worked on", or "Responsible for") and overwrought buzzwords (such as "Spearheaded", "Revolutionized", or "Orchestrated").
- Banned filler verbs ("Utilize", "Leverage", "Enhance") anywhere in a bullet.
- Subjective filler adjectives and adverbs like "robust", "innovative", "diligently", or "meticulously".
- Bullets longer than 200 characters that are hard for recruiters to scan quickly.
- Outdated contact email domains like Yahoo, Hotmail, or AOL.
- Skills issues, including combined entries like `C/C++`, proficiency phrases like "Proficient in", soft skills like "Communication", basic tools like Microsoft Word or Excel, listing GitHub without Git, or putting the word "Project" inside a project title.

Fixing those in the editor clears the warning immediately.

## The full 0-100 analysis report

Once your draft feels solid, open the **Analysis** tab on your resume and click **Analyse**.

Michikan combines the 16 rule checks with an AI wording audit across your summary, skills, experience, projects, and education. The AI never judges your seniority, potential, or personality, and it never invents metrics or rewrites your bullets for you. Its job is strictly to audit how each section is written.

In experience and project bullets, it flags missing outcomes (`No result stated`), unquantified claims like "significantly improved" (`Vague claim`), phrasing such as "part of a team that" that hides what you personally did (`Unclear personal contribution`), and bullets focused on operating a tool rather than the problem solved (`Focuses on the tool, not the problem`).

Across the rest of the resume, it cross-checks your bullets against your **Skills** tab so technologies mentioned in work or projects are not missing from skills (`Skill missing from Skills`), and listed skills actually appear in your bullets (`Skill never demonstrated`). It also catches miscased technology names like `postgresql` instead of `PostgreSQL`, personal demographic details that do not belong on an engineering resume, unpaid clubs or volunteer roles listed as paid work, and summaries included when you have under 10 years of paid, non-internship experience without a career change or 12+ month gap.

Every finding carries a penalty based on severity: 10 points for High, 5 for Medium, and 2 for Low. Your score starts at 100 and subtracts the findings, down to a floor of 0. As you fix issues and re-run analysis, the score moves with your changes.

## Filter findings and jump straight to the line

A long list of issues is tiring to work through if you have to hunt for each bullet yourself. On the **Analysis** tab, you can narrow the report using filter chips for **All**, **High**, **Medium**, **Low**, and **Quick fixes**.

Findings are grouped by section in the same order as your resume. Each card shows the issue label, the exact line number when it applies to a bullet, a severity badge, and a short imperative fix. Clicking any card switches to the **Edit** tab, opens the right section, and selects the exact line in your bullet box so you can edit it right away.

## Stale report tracking and auto-run

If you edit and save a resume after running an analysis, Michikan detects that the resume has changed and shows a banner at the top of the report: **Resume changed since this analysis**, with a **Re-analyse** button ready when you want a fresh score.

By default, full AI analysis runs only when you click **Analyse**, so you do not spend runs while making small edits. If you prefer automatic updates, head to **Account** settings and turn on **Analyse resumes automatically when I save**. Once enabled, Michikan waits until you finish a burst of edits before queuing a single run.

## Privacy and allowances

Your resume contains personal career history, so AI analysis runs with data collection and model training turned off on the provider side.

On the **Free** plan, you get unlimited resumes, unlimited LaTeX PDF downloads, unlimited live editor linting, job tracking, and **10 AI analysis runs per UTC day**. If you are iterating heavily across multiple tailored resumes, **Pro** is **$5/month** and gives you **100 AI analysis runs per UTC day** along with optional auto-analysis on save.

## Try Michikan v1.0 today

Everything described above is live in **Michikan v1.0**.

Test the workflow right away in the [live resume builder sandbox](https://www.michikan.dev/#try-workspace), [create a free account](https://app.michikan.dev/signup) (includes 10 AI analysis runs per UTC day, unlimited resumes, unlimited LaTeX PDF downloads, and unlimited live editor linting), or [inspect the code on GitHub](https://github.com/whoami-amrit/michikan). Whenever you need daily iterations across multiple resumes, you can upgrade to **Pro** ($5/month for 100 AI analysis runs per UTC day and optional auto-analysis on save) directly inside **Account** settings.
