---
title: "Privacy Policy"
description: "How Michikan collects, uses, stores, and protects your personal data across www.michikan.dev and app.michikan.dev."
effectiveDate: 2026-12-03
lastUpdated: 2026-12-03
---

## 1. Who We Are

This Privacy Policy explains how **Amrit Kashyap**, operating **Michikan** ("Michikan", "we", "us", or "our") from India, handles personal information when you visit [www.michikan.dev](https://www.michikan.dev) or use the hosted application at [app.michikan.dev](https://app.michikan.dev) (together, the "Service").

If you have questions or want to exercise any privacy right, contact us at [amrit.kashyap@proton.me](mailto:amrit.kashyap@proton.me).

## 2. Data We Collect and Why

We collect only the information needed to run your account, render and analyze your resumes, track your job applications, and handle optional Pro billing.

| Category                        | What We Collect                                                                                                                                                                                                                                                                                       | Why We Use It                                                                                                                                                       |
| :------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Account information**         | Full name, email address, bcrypt-hashed password, and email verification status (plus temporary hashed 6-digit OTP codes).                                                                                                                                                                            | Create and authenticate your account, verify your email, and send account-related notices.                                                                          |
| **Session & security metadata** | Hashed refresh token, IP address, browser User-Agent, and session timestamps.                                                                                                                                                                                                                         | Keep you signed in securely, detect invalid or suspicious token usage, and protect the Service from abuse.                                                          |
| **Resume & job-search content** | Structured resume JSON (contact details, summary, work experience, education, projects, skills), resume drafts, uploaded resume files (PDF, DOCX, PNG, JPEG), rendered LaTeX PDFs, AI analysis reports, and job application records (company, role, job description, links, status, interview notes). | Provide the resume editor, PDF compiler, AI resume import and wording analysis, and job application tracker.                                                        |
| **AI usage metadata**           | AI run type (analysis or extraction), status, provider generation ID, token counts, cost, and timestamps.                                                                                                                                                                                             | Enforce Free and Pro AI run allowances and monitor reliability.                                                                                                     |
| **Billing metadata**            | Plan tier (Free or Pro), subscription status, renewal/expiration timestamps, cancellation preference, and Dodo Payments customer/subscription IDs.                                                                                                                                                    | Manage your Pro entitlement and link you to your billing portal. Full card and banking details are collected directly by Dodo Payments and never touch our servers. |
| **Local preferences**           | Theme preferences (`theme`, `app-theme`) and unsaved job application form drafts (`new-job-form`) saved in browser `localStorage`, plus sidebar layout state (`sidebar_state`) saved in a client-side cookie.                                                                                         | Remember your visual theme and sidebar state on your device, and preserve unsaved job application form inputs locally.                                              |

## 3. What We Do Not Collect (No Trackers or Ads)

- **No analytics or ad trackers.** Neither `www.michikan.dev` nor `app.michikan.dev` loads third-party web analytics, advertising pixels, behavioral trackers, or social media tracking scripts.
- **No data sales.** We never sell, rent, or broker your personal data or resume content to recruiters, data brokers, or advertisers.
- **No AI model training.** We do not use your resumes, uploaded files, or job records to train AI models.

## 4. Cookies and Local Storage

Michikan uses only strictly necessary cookies and local storage required for authentication, UI preferences, and unsaved form drafts:

| Storage Item    | Type                                                             | Duration                           | Purpose                                                                         |
| :-------------- | :--------------------------------------------------------------- | :--------------------------------- | :------------------------------------------------------------------------------ |
| `access_token`  | `httpOnly`, `Secure`, `SameSite=Lax` cookie (`app.michikan.dev`) | 10 minutes                         | Authenticates API requests while you are logged in.                             |
| `refresh_token` | `httpOnly`, `Secure`, `SameSite=Lax` cookie (`app.michikan.dev`) | 7 days                             | Refreshes your login session without asking for your password every 10 minutes. |
| `sidebar_state` | Client-side cookie (`app.michikan.dev`, `path=/`)                | 7 days                             | Remembers your sidebar collapsed or expanded state.                             |
| `theme`         | Browser `localStorage` (`www.michikan.dev`)                      | Persistent until cleared           | Stores your marketing site theme choice (`light`, `dark`, or `system`).         |
| `app-theme`     | Browser `localStorage` (`app.michikan.dev`)                      | Persistent until cleared           | Stores your web app theme choice (`light`, `dark`, or `system`).                |
| `new-job-form`  | Browser `localStorage` (`app.michikan.dev`)                      | Persistent until submitted/cleared | Preserves unsaved job application form inputs locally on your device.           |

Because we do not use advertising or analytics cookies, we do not display a third-party cookie tracking banner.

## 5. How AI Features Handle Your Data

- **Live in-editor linting** runs locally inside your browser. It does not send your edits to our servers or any AI provider and does not consume AI runs.
- **AI resume analysis and resume import** run only when you trigger them (or when you opt in to automatic analysis on save in your account settings). When triggered, the relevant structured resume data or uploaded resume file is sent via **OpenRouter** directly to **OpenAI** with provider data collection explicitly disabled (`data_collection: "deny"`) and no provider fallbacks.
- **Temporary import files.** When you upload a PDF, DOCX, PNG, or JPEG resume for import, the file is staged temporarily in private AWS S3 storage so the background worker can extract it, and is automatically deleted once extraction finishes or permanently fails.

## 6. Sub-Processors and Third-Party Services

We rely on a small set of infrastructure and service providers to operate Michikan. We share only the minimum data each provider needs to perform its function:

| Provider                           | Role                                                       | Data Processed                                                                                                                                                                                                 |
| :--------------------------------- | :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Supabase**                       | Hosted PostgreSQL database                                 | Account details, sessions, resumes, drafts, job records, AI usage logs, and billing status references.                                                                                                         |
| **Amazon Web Services (S3 & SES)** | File storage and transactional email                       | Rendered resume PDFs (served via 10-minute signed URLs), temporary uploaded resume files during import, and email verification OTP messages.                                                                   |
| **OpenRouter & OpenAI**            | AI inference for resume analysis and file extraction       | Resume text or uploaded resume files submitted for analysis/extraction (`data_collection: "deny"` enabled).                                                                                                    |
| **Dodo Payments**                  | Merchant of Record for Pro billing                         | Email address, name, internal user ID, billing/tax information, and payment method details (handled directly by Dodo Payments under [Dodo Payments' Privacy Policy](https://dodopayments.com/privacy-policy)). |
| **Cloudflare**                     | Static site hosting, DNS, TLS, and edge security           | Standard HTTP connection metadata (such as IP address and request headers) for routing and DDoS protection.                                                                                                    |
| **Cloud infrastructure provider**  | Application server, API, background workers, and job queue | Processes active application requests, LaTeX PDF compilation, and queued background jobs.                                                                                                                      |

We may also disclose information if required to do so by a valid legal order or to protect the rights, safety, and security of Michikan and its users.

## 7. Data Retention

We retain personal data only for as long as necessary to provide the Service or meet legal obligations:

- **Account, resumes, rendered PDFs, and job records:** Retained while your account remains active, until you delete specific items or request account deletion.
- **Resume drafts:** Automatically expire and are permanently purged **30 days** after they were last updated.
- **Uploaded import files (PDF, DOCX, PNG, JPEG):** Staged temporarily during extraction and deleted automatically upon completion or final failure.
- **Email verification OTPs:** Expire after **10 minutes** and are deleted once verified.
- **Login sessions:** Logging out deletes your active session record from our database and clears auth cookies. Inactive refresh tokens expire after **7 days**.
- **Billing and tax records:** Managed and retained by Dodo Payments (along with minimal billing status references where required) to satisfy tax, accounting, fraud-prevention, and statutory recordkeeping obligations.
- **Backups:** Encrypted database backups cycle out automatically according to our database provider's retention schedule.

## 8. Security

We use standard technical and organizational measures to protect your data, including HTTPS/TLS encryption in transit, bcrypt hashing for passwords and refresh tokens, `httpOnly` and `Secure` session cookies, short-lived (10-minute) pre-signed URLs for PDF downloads, and database access controls.

No internet service can guarantee absolute security. If we ever learn of a security breach affecting your personal data, we will notify affected users and relevant authorities as required by applicable law.

## 9. International Data Transfers

Michikan is operated from India, and our infrastructure and sub-processors (such as AWS, Supabase, OpenAI, OpenRouter, Cloudflare, and Dodo Payments) may process data in the United States, the European Union, India, or other countries. Where data is transferred internationally, we rely on our providers' contractual and technical safeguards (such as Standard Contractual Clauses or equivalent mechanisms where applicable).

## 10. Your Privacy Rights

Depending on where you live—including under **India's Digital Personal Data Protection (DPDP) Act**, the **EU/UK GDPR**, or **US state privacy laws (such as the CCPA/CPRA)**—you have rights regarding your personal data:

- **Access and portability:** Request a copy of the personal data we hold about you in a portable format.
- **Correction:** Update your name, resumes, and job records directly in the app, or ask us to correct inaccurate records.
- **Deletion (erasure):** Delete individual resumes, drafts, or job entries in the app at any time, or request full deletion of your account and associated data.
- **Withdraw consent / control preferences:** Turn off optional automatic AI analysis at any time in **Account** settings, or stop using AI features while continuing to use the editor and tracker.
- **Non-discrimination:** We will never penalize you for exercising your privacy rights.
- **Complaints:** You have the right to lodge a complaint with your local data protection authority (such as the Data Protection Board of India, an EU supervisory authority, or the UK ICO).

**Legal bases (for EEA/UK users):** We process your data to perform our contract with you (providing the Service you signed up for), based on your consent where applicable (such as optional auto-analysis), for our legitimate interests (securing the Service and preventing abuse), and to comply with legal and tax obligations.

### How to Request Account Deletion or a Data Export

Because self-serve account deletion is not yet available in the app, email **[amrit.kashyap@proton.me](mailto:amrit.kashyap@proton.me)** from the email address registered to your Michikan account with the subject **"Account Deletion Request"** or **"Data Export Request"**.

We will verify your request and fulfill it within **30 days**. Note that billing and tax records processed by Dodo Payments may be retained as required by law, and encrypted backups cycle out automatically.

## 11. Children's Privacy

The Service is not directed to children under **16 years of age**, and we do not knowingly collect personal data from anyone under 16. Users who are under the age of legal majority in their jurisdiction (including users under 18 in India) must have parental or legal guardian consent to use the Service. If you believe a child has provided personal data to us without required consent, email [amrit.kashyap@proton.me](mailto:amrit.kashyap@proton.me) and we will promptly delete it.

## 12. Changes to This Policy

We may update this Privacy Policy as Michikan evolves. We will update the "Last updated" date at the top of this page, and for material changes we will notify registered users by email or through a clear notice in the application.

## 13. Contact

For privacy questions, data-export requests, deletion requests, or grievance inquiries:

**Amrit Kashyap (Michikan)**
Email: [amrit.kashyap@proton.me](mailto:amrit.kashyap@proton.me)
Website: [https://www.michikan.dev](https://www.michikan.dev)
