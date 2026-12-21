import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import path from 'path';
import { type IResumeJson } from 'shared';

import { getResumeTex } from './template';

const TEX_FILE_NAME = 'resume.tex';
const PDF_FILE_NAME = 'resume.pdf';
const PDFLATEX_TIMEOUT_MS = 30_000;
const PDFLATEX_FORCE_KILL_DELAY_MS = 5_000;

function runPdfLatex(workDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | null = null;

    const child = spawn(
      'pdflatex',
      [
        '-no-shell-escape',
        '-interaction=nonstopmode',
        `-output-directory=${workDir}`,
        TEX_FILE_NAME,
      ],
      { cwd: workDir, stdio: 'ignore' },
    );

    const clearTimers = () => {
      clearTimeout(timer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      forceKillTimer = setTimeout(() => {
        child.kill('SIGKILL');
      }, PDFLATEX_FORCE_KILL_DELAY_MS);
      forceKillTimer.unref();
    }, PDFLATEX_TIMEOUT_MS);

    child.on('close', (code) => {
      clearTimers();

      if (timedOut) {
        reject(new Error('PDF render timed out'));
        return;
      }

      if (code === 0) {
        resolve();
      } else {
        reject(new Error('Failed to compile PDF'));
      }
    });

    child.on('error', (err) => {
      clearTimers();
      reject(err);
    });
  });
}

export async function compileResumePdfToFile(
  workDir: string,
  json: IResumeJson,
): Promise<{ texFilePath: string; pdfFilePath: string }> {
  await fs.mkdir(workDir, { recursive: true });

  const texFilePath = path.join(workDir, TEX_FILE_NAME);
  const pdfFilePath = path.join(workDir, PDF_FILE_NAME);

  await fs.writeFile(texFilePath, getResumeTex(json), 'utf-8');
  await runPdfLatex(workDir);
  await fs.access(pdfFilePath);

  return { texFilePath, pdfFilePath };
}

export async function compileResumePdfBuffer(
  renderOutputPath: string,
  json: IResumeJson,
): Promise<Buffer> {
  const workDir = path.join(renderOutputPath, `guest-${randomUUID()}`);

  try {
    const { pdfFilePath } = await compileResumePdfToFile(workDir, json);
    return await fs.readFile(pdfFilePath);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
