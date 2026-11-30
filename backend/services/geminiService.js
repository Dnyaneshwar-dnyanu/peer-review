const { GoogleGenAI, Type } = require('@google/genai');

const DEFAULT_FREE_TIER_MODEL = 'gemini-3.5-flash-lite';

class GeminiServiceError extends Error {
    constructor(message, code = 'AI_SERVICE_ERROR', statusCode = 502) {
        super(message);
        this.name = 'GeminiServiceError';
        this.code = code;
        this.statusCode = statusCode;
    }
}

const getConfiguredGeminiModel = () => {
    const model = process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim();
    return model || DEFAULT_FREE_TIER_MODEL;
};

const classifyGeminiError = (err, modelName) => {
    if (err instanceof GeminiServiceError) return err;

    const status = Number(err?.status || err?.statusCode || err?.code || 0);
    const msg = String(err?.message || err || '');
    const lower = msg.toLowerCase();

    if (
        status === 401 ||
        status === 403 ||
        /api_key_invalid|api key not valid|invalid api key|permission_denied|unauthenticated/i.test(msg)
    ) {
        return new GeminiServiceError(
            'Gemini API key is invalid or lacks permission. Please verify GEMINI_API_KEY on the server.',
            'INVALID_API_KEY',
            502
        );
    }

    if (/quota|billing|exceeded your current quota|daily limit/i.test(lower)) {
        return new GeminiServiceError(
            `Gemini free-tier quota exhausted for model "${modelName}". Please wait for quota reset or check API usage.`,
            'QUOTA_EXHAUSTED',
            429
        );
    }

    if (status === 429 || /rate limit|too many requests|resource_exhausted/i.test(lower)) {
        return new GeminiServiceError(
            `Gemini API rate limit reached for model "${modelName}". Please retry shortly.`,
            'RATE_LIMITED',
            429
        );
    }

    if (status === 503 || /high demand|overloaded|service unavailable/i.test(lower)) {
        return new GeminiServiceError(
            `Configured Gemini model "${modelName}" is experiencing temporary high demand (503). Please retry shortly without switching silently.`,
            'MODEL_UNAVAILABLE',
            503
        );
    }

    if (
        status === 404 ||
        /model.*not found|no longer available|not supported|unavailable/i.test(lower)
    ) {
        return new GeminiServiceError(
            `Configured Gemini model "${modelName}" is unavailable or deprecated for this API key. Update GEMINI_MODEL (for example, gemini-3.5-flash-lite) without switching silently.`,
            'MODEL_UNAVAILABLE',
            503
        );
    }

    if (status === 400 || /invalid_argument|unsupported/i.test(lower)) {
        return new GeminiServiceError(
            `Gemini rejected the evaluation input: ${msg}`,
            'UNSUPPORTED_INPUT',
            400
        );
    }

    if (/fetch failed|etimedout|econnrefused|enotfound|network|timeout|abort/i.test(lower)) {
        return new GeminiServiceError(
            'Network error while communicating with Gemini API. Please retry.',
            'NETWORK_ERROR',
            503
        );
    }

    return new GeminiServiceError(
        `Gemini evaluation failed: ${msg || 'Unknown error'}`,
        'AI_SERVICE_ERROR',
        502
    );
};

/**
 * Execute structured JSON content generation with the configured Gemini Flash model.
 * Never falls back silently to another/paid model if the configured model fails.
 */
const generateStructuredEvaluation = async ({ systemInstruction, prompt, responseSchema, clientFactory }) => {
    const apiKey = process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim();
    if (!apiKey) {
        throw new GeminiServiceError(
            'GEMINI_API_KEY is not configured on the server.',
            'INVALID_API_KEY',
            500
        );
    }

    const modelName = getConfiguredGeminiModel();

    try {
        const ai = clientFactory ? clientFactory(apiKey) : new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
                temperature: 0.2
            }
        });

        const rawText = typeof response?.text === 'function' ? response.text() : response?.text;
        if (!rawText || !String(rawText).trim()) {
            throw new GeminiServiceError(
                'Gemini returned an empty evaluation response.',
                'INVALID_AI_RESPONSE',
                502
            );
        }

        let parsed;
        try {
            parsed = JSON.parse(String(rawText).trim());
        } catch {
            throw new GeminiServiceError(
                'Gemini returned malformed JSON output.',
                'INVALID_AI_RESPONSE',
                502
            );
        }

        return {
            modelName,
            data: parsed
        };
    } catch (err) {
        throw classifyGeminiError(err, modelName);
    }
};

module.exports = {
    generateStructuredEvaluation,
    getConfiguredGeminiModel,
    classifyGeminiError,
    GeminiServiceError,
    Type
};
