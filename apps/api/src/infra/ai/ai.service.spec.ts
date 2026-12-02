import { Logger } from '@nestjs/common';
import { z } from 'zod';

import { AiFatalError, AiRetryableError } from './ai.errors';
import { AI_MODEL, AI_TIMEOUT_MS, AiService, OPENROUTER_URL } from './ai.service';
import type { IOpenRouterRequest, OpenRouterContentPart } from './openrouter.types';

const TestOutputSchema = z.object({
  summary: z.string(),
  score: z.number(),
});

const TEST_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'score'],
  properties: {
    summary: { type: 'string' },
    score: { type: 'number' },
  },
};

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function captureRejectedError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error('Expected promise to reject');
}

describe('AiService', () => {
  let service: AiService;
  let fetchSpy: jest.SpiedFunction<typeof globalThis.fetch>;
  let timeoutSpy: jest.SpiedFunction<typeof AbortSignal.timeout>;

  beforeEach(() => {
    service = new AiService({
      openRouterApiKey: 'test-default-key',
      openRouterOcrApiKey: 'test-ocr-key',
    });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    fetchSpy = jest.spyOn(globalThis, 'fetch');
    timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('preserves exact default request shape and usage parsing for text callers', async () => {
    const controller = new AbortController();
    timeoutSpy.mockReturnValue(controller.signal);

    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({
        id: 'gen-default-1',
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({ summary: 'Strong match', score: 92 }),
            },
          },
        ],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 45,
          prompt_tokens_details: { cached_tokens: 80 },
          cost: 0.0012,
        },
      }),
    );

    const result = await service.generateJson({
      system: 'System prompt',
      user: 'Analyze this resume',
      schemaName: 'resume_analysis',
      jsonSchema: TEST_JSON_SCHEMA,
      zodSchema: TestOutputSchema,
    });

    expect(timeoutSpy).toHaveBeenCalledWith(AI_TIMEOUT_MS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(OPENROUTER_URL);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      Authorization: 'Bearer test-default-key',
      'Content-Type': 'application/json',
      'X-OpenRouter-Title': 'Michikan',
    });
    expect(init?.signal).toBe(controller.signal);

    const parsedBody = JSON.parse(init?.body as string) as IOpenRouterRequest;
    expect(parsedBody).toEqual({
      model: AI_MODEL,
      messages: [
        { role: 'system', content: 'System prompt' },
        { role: 'user', content: 'Analyze this resume' },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'resume_analysis',
          strict: true,
          schema: TEST_JSON_SCHEMA,
        },
      },
      temperature: 0,
      max_tokens: 1000,
      provider: {
        order: ['openai'],
        allow_fallbacks: false,
        require_parameters: true,
        data_collection: 'deny',
      },
    });
    expect('reasoning' in parsedBody).toBe(false);
    expect('plugins' in parsedBody).toBe(false);

    expect(result.data).toEqual({ summary: 'Strong match', score: 92 });
    expect(result.usage).toEqual({
      generationId: 'gen-default-1',
      promptTokens: 120,
      cachedTokens: 80,
      completionTokens: 45,
      cost: 0.0012,
      latencyMs: expect.any(Number) as number,
    });
  });

  it('serializes multimodal PDF file parts and custom overrides accurately', async () => {
    const controller = new AbortController();
    timeoutSpy.mockReturnValue(controller.signal);

    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({
        id: 'gen-pdf-1',
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({ summary: 'Extracted PDF', score: 100 }),
            },
          },
        ],
        usage: {
          prompt_tokens: 500,
          completion_tokens: 200,
          prompt_tokens_details: null,
          cost: null,
        },
      }),
    );

    const userParts: OpenRouterContentPart[] = [
      {
        type: 'file',
        file: {
          filename: 'resume.pdf',
          file_data: 'data:application/pdf;base64,JVBERi0xLjQ=',
        },
      },
      {
        type: 'text',
        text: 'Extract this resume',
      },
    ];

    const result = await service.generateJson({
      system: 'Extract JSON',
      user: userParts,
      schemaName: 'resume_extraction',
      jsonSchema: TEST_JSON_SCHEMA,
      zodSchema: TestOutputSchema,
      apiKey: 'custom-ocr-key',
      model: 'openai/gpt-6-luna',
      reasoning: { effort: 'none' },
      plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
      temperature: 0.2,
      maxTokens: 4096,
      timeoutMs: 45_000,
    });

    expect(timeoutSpy).toHaveBeenCalledWith(45_000);
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.headers).toEqual({
      Authorization: 'Bearer custom-ocr-key',
      'Content-Type': 'application/json',
      'X-OpenRouter-Title': 'Michikan',
    });

    const parsedBody = JSON.parse(init?.body as string) as IOpenRouterRequest;
    expect(parsedBody).toEqual({
      model: 'openai/gpt-6-luna',
      messages: [
        { role: 'system', content: 'Extract JSON' },
        { role: 'user', content: userParts },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'resume_extraction',
          strict: true,
          schema: TEST_JSON_SCHEMA,
        },
      },
      temperature: 0.2,
      max_tokens: 4096,
      provider: {
        order: ['openai'],
        allow_fallbacks: false,
        require_parameters: true,
        data_collection: 'deny',
      },
      reasoning: { effort: 'none' },
      plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
    });

    expect(result.data).toEqual({ summary: 'Extracted PDF', score: 100 });
    expect(result.usage.cachedTokens).toBe(0);
    expect(result.usage.cost).toBeNull();
  });

  it('serializes multimodal image_url content parts', async () => {
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({
        id: 'gen-img-1',
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({ summary: 'Extracted Image', score: 88 }),
            },
          },
        ],
      }),
    );

    const userParts: OpenRouterContentPart[] = [
      {
        type: 'image_url',
        image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' },
      },
      {
        type: 'text',
        text: 'Extract image resume',
      },
    ];

    const result = await service.generateJson({
      system: 'Extract JSON',
      user: userParts,
      schemaName: 'resume_extraction',
      jsonSchema: TEST_JSON_SCHEMA,
      zodSchema: TestOutputSchema,
      apiKey: 'custom-ocr-key',
      model: 'openai/gpt-6-luna',
      temperature: null,
    });

    const [, init] = fetchSpy.mock.calls[0];
    const parsedBody = JSON.parse(init?.body as string) as IOpenRouterRequest;
    expect(parsedBody.messages[1]).toEqual({ role: 'user', content: userParts });
    expect('temperature' in parsedBody).toBe(false);
    expect(result.data).toEqual({ summary: 'Extracted Image', score: 88 });
  });

  it('classifies HTTP 402 as AiFatalError with credits reason', async () => {
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({ id: 'gen-402', error: { code: 402, message: 'No credits' } }, 402),
    );

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiFatalError);
    if (error instanceof AiFatalError) {
      expect(error.reason).toBe('credits');
      expect(error.generationId).toBe('gen-402');
    }
  });

  it.each([400, 401])('classifies HTTP %i as AiFatalError with client reason', async (status) => {
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({ id: `gen-${status}`, error: { message: 'Client error' } }, status),
    );

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiFatalError);
    if (error instanceof AiFatalError) {
      expect(error.reason).toBe('client');
      expect(error.generationId).toBe(`gen-${status}`);
    }
  });

  it.each([408, 429, 500, 503])(
    'classifies HTTP %i as AiRetryableError with provider reason',
    async (status) => {
      fetchSpy.mockResolvedValueOnce(
        createJsonResponse({ id: `gen-${status}`, error: { message: 'Transient' } }, status),
      );

      const error = await captureRejectedError(
        service.generateJson({
          system: 'sys',
          user: 'usr',
          schemaName: 'test',
          jsonSchema: TEST_JSON_SCHEMA,
          zodSchema: TestOutputSchema,
        }),
      );

      expect(error).toBeInstanceOf(AiRetryableError);
      if (error instanceof AiRetryableError) {
        expect(error.reason).toBe('provider');
        expect(error.generationId).toBe(`gen-${status}`);
      }
    },
  );

  it('classifies network or timeout rejection as AiRetryableError with provider reason', async () => {
    fetchSpy.mockRejectedValueOnce(new DOMException('The operation timed out', 'TimeoutError'));

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiRetryableError);
    if (error instanceof AiRetryableError) {
      expect(error.reason).toBe('provider');
    }
  });

  it('classifies content_filter finish_reason as AiFatalError with content_filter reason', async () => {
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({
        id: 'gen-filter',
        choices: [{ finish_reason: 'content_filter', message: { content: null } }],
      }),
    );

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiFatalError);
    if (error instanceof AiFatalError) {
      expect(error.reason).toBe('content_filter');
      expect(error.generationId).toBe('gen-filter');
    }
  });

  it('classifies length finish_reason as AiRetryableError with output reason', async () => {
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({
        id: 'gen-length',
        choices: [{ finish_reason: 'length', message: { content: '{"summary":"partial' } }],
      }),
    );

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiRetryableError);
    if (error instanceof AiRetryableError) {
      expect(error.reason).toBe('output');
      expect(error.generationId).toBe('gen-length');
    }
  });

  it.each([
    ['missing choices', { id: 'gen-no-choices', choices: [] }],
    [
      'choice error',
      {
        id: 'gen-choice-err',
        choices: [{ error: { code: 500, message: 'Upstream failure' } }],
      },
    ],
    [
      'empty content',
      {
        id: 'gen-empty',
        choices: [{ finish_reason: 'stop', message: { content: '' } }],
      },
    ],
    [
      'invalid JSON',
      {
        id: 'gen-bad-json',
        choices: [{ finish_reason: 'stop', message: { content: '{not json' } }],
      },
    ],
    [
      'Zod schema validation failure',
      {
        id: 'gen-bad-zod',
        choices: [
          {
            finish_reason: 'stop',
            message: { content: JSON.stringify({ summary: 123, score: 'wrong' }) },
          },
        ],
      },
    ],
  ])('classifies %s as AiRetryableError with output reason', async (_label, payload) => {
    fetchSpy.mockResolvedValueOnce(createJsonResponse(payload));

    const error = await captureRejectedError(
      service.generateJson({
        system: 'sys',
        user: 'usr',
        schemaName: 'test',
        jsonSchema: TEST_JSON_SCHEMA,
        zodSchema: TestOutputSchema,
      }),
    );

    expect(error).toBeInstanceOf(AiRetryableError);
    if (error instanceof AiRetryableError) {
      expect(error.reason).toBe('output');
    }
  });
});
