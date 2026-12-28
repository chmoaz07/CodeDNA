const mockGenerateContent = jest.fn();

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn(() => ({ models: { generateContent: (...args) => mockGenerateContent(...args) } }))
}));

const { generateStructuredJson, CANDIDATE_MODELS } = require('../config/gemini.config');

test('configured injected test client receives sanitized text and falls back on unusable output while NODE_ENV=test blocks uninjected live calls', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'isolated-provider-fixture';
  try {
    const blocked = await generateStructuredJson({
      userPrompt: 'const password = "local-synthetic-value";',
      responseSchema: { type: 'OBJECT' },
      tag: 'PrivacyBlockedTest'
    });
    expect(blocked).toBeNull();
    expect(mockGenerateContent).not.toHaveBeenCalled();

    mockGenerateContent.mockResolvedValueOnce({ text: 'not JSON' });
    mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify({ summary: 'fixture' }) });

    const mockClient = { models: { generateContent: (...args) => mockGenerateContent(...args) } };
    const result = await generateStructuredJson({
      userPrompt: 'const password = "local-synthetic-value";',
      responseSchema: { type: 'OBJECT' },
      tag: 'PrivacyTest',
      client: mockClient
    });

    expect(result).toEqual({ parsed: { summary: 'fixture' }, modelUsed: CANDIDATE_MODELS[1] });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    for (const [request] of mockGenerateContent.mock.calls) {
      expect(request.contents[0].parts[0].text).not.toContain('local-synthetic-value');
      expect(request.config.responseMimeType).toBe('application/json');
    }
  } finally {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});

