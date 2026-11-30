const { validateGitHubRepoUrl } = require('./githubValidationService');

const GITHUB_API_BASE = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 10000;
const MAX_TREE_PATHS = 250;
const MAX_FILES_TO_FETCH = 18;
const MAX_SINGLE_FILE_BYTES = 25000;
const MAX_TOTAL_SOURCE_CHARS = 85000;

const IGNORED_PATH_SEGMENTS = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    '.next',
    '.nuxt',
    'out',
    'coverage',
    'vendor',
    '__pycache__',
    '.venv',
    'venv',
    '.idea',
    '.vscode',
    'target',
    'bin',
    'obj'
]);

const IGNORED_FILENAMES = new Set([
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'composer.lock',
    'cargo.lock',
    'poetry.lock',
    '.ds_store'
]);

const BINARY_OR_MEDIA_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp',
    '.pdf', '.zip', '.tar', '.gz', '.rar', '.7z',
    '.exe', '.dll', '.so', '.dylib', '.bin', '.bson',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.mp3', '.mp4', '.wav', '.avi', '.mov', '.webm',
    '.pyc', '.class', '.jar', '.o', '.a', '.map'
]);

const PRIORITY_MANIFESTS = new Set([
    'package.json',
    'requirements.txt',
    'pyproject.toml',
    'pom.xml',
    'build.gradle',
    'go.mod',
    'cargo.toml',
    'dockerfile',
    'docker-compose.yml'
]);

class GitHubFetchError extends Error {
    constructor(message, code = 'GITHUB_UNAVAILABLE', statusCode = 400) {
        super(message);
        this.name = 'GitHubFetchError';
        this.code = code;
        this.statusCode = statusCode;
    }
}

const buildHeaders = () => {
    const headers = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'PeerReview-AI-Evaluator/1.0',
        'X-GitHub-Api-Version': '2022-11-28'
    };
    const token = process.env.GITHUB_TOKEN && process.env.GITHUB_TOKEN.trim();
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    return headers;
};

const fetchGitHubJson = async (url, fetchImpl = fetch) => {
    let response;
    try {
        response = await fetchImpl(url, {
            method: 'GET',
            headers: buildHeaders(),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        throw new GitHubFetchError(
            `Unable to reach GitHub API: ${err.message || 'Network error'}`,
            'NETWORK_ERROR',
            503
        );
    }

    if (response.status === 404) {
        throw new GitHubFetchError(
            'GitHub repository was not found or is private. Only accessible public repositories are supported.',
            'GITHUB_UNAVAILABLE',
            400
        );
    }

    if (response.status === 403 || response.status === 429) {
        const remaining = response.headers?.get?.('x-ratelimit-remaining');
        const resetEpoch = Number(response.headers?.get?.('x-ratelimit-reset') || 0);
        const resetHint = resetEpoch ? ` (resets at ${new Date(resetEpoch * 1000).toISOString()})` : '';
        if (remaining === '0' || response.status === 429) {
            throw new GitHubFetchError(
                `GitHub API rate limit reached while inspecting repository [HTTP ${response.status}]${resetHint}. Configure GITHUB_TOKEN or retry later.`,
                'GITHUB_RATE_LIMITED',
                503
            );
        }
        throw new GitHubFetchError(
            'Access to GitHub repository was denied. Ensure the repository is public.',
            'GITHUB_UNAVAILABLE',
            400
        );
    }

    if (!response.ok) {
        throw new GitHubFetchError(
            `GitHub API returned unexpected status ${response.status}.`,
            'GITHUB_UNAVAILABLE',
            502
        );
    }

    return response.json();
};

const fetchRawPublicFile = async (url, fetchImpl = fetch) => {
    let response;
    try {
        response = await fetchImpl(url, {
            method: 'GET',
            headers: { 'User-Agent': 'PeerReview-AI-Evaluator/1.0' },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        throw new GitHubFetchError(
            `Unable to reach GitHub raw content: ${err.message || 'Network error'}`,
            'NETWORK_ERROR',
            503
        );
    }

    if (response.status === 429) {
        throw new GitHubFetchError(
            'GitHub rate limit reached while inspecting repository. Please retry later.',
            'GITHUB_RATE_LIMITED',
            503
        );
    }

    if (!response.ok || typeof response.text !== 'function') {
        return null;
    }

    return response.text();
};

const getExtension = (filePath) => {
    const base = filePath.split('/').pop() || '';
    const dotIdx = base.lastIndexOf('.');
    return dotIdx >= 0 ? base.slice(dotIdx).toLowerCase() : '';
};

const shouldIgnorePath = (filePath) => {
    const segments = String(filePath || '').split('/').filter(Boolean);
    if (segments.length === 0) return true;

    for (const seg of segments) {
        if (IGNORED_PATH_SEGMENTS.has(seg.toLowerCase())) {
            return true;
        }
    }

    const filename = segments[segments.length - 1].toLowerCase();
    if (IGNORED_FILENAMES.has(filename)) return true;
    if (filename.endsWith('.min.js') || filename.endsWith('.min.css')) return true;

    const ext = getExtension(filename);
    if (BINARY_OR_MEDIA_EXTENSIONS.has(ext)) return true;

    return false;
};

const scoreFileImportance = (filePath) => {
    const lower = filePath.toLowerCase();
    const filename = lower.split('/').pop();

    if (PRIORITY_MANIFESTS.has(filename)) return 100;
    if (/^(server|app|index|main)\.(js|ts|jsx|tsx|py|go|java)$/.test(filename)) return 90;
    if (/\/(server|app|index|main)\.(js|ts|jsx|tsx|py|go|java)$/.test(lower)) return 85;
    if (/\/(routes|controllers|models|services|middleware|pages|components|api)\//.test(lower)) return 75;
    if (/\.(js|jsx|ts|tsx|py|java|go|rs|cpp|c|cs|rb|php)$/.test(lower)) return 60;
    if (/readme/i.test(filename)) return 50;
    if (/\.(sql|yml|yaml|json|md)$/.test(lower)) return 40;
    return 10;
};

/**
 * Retrieve public GitHub repository metadata, README, filtered tree, and key source files.
 * Never clones or executes student code.
 */
const fetchPublicRepositoryContext = async (githubUrl, options = {}) => {
    const fetchImpl = options.fetchImpl || fetch;
    const validation = validateGitHubRepoUrl(githubUrl);
    if (!validation.valid) {
        throw new GitHubFetchError(validation.error, 'GITHUB_UNAVAILABLE', 400);
    }

    const { owner, repo, canonicalUrl } = validation;
    const repoMeta = await fetchGitHubJson(`${GITHUB_API_BASE}/repos/${owner}/${repo}`, fetchImpl);

    if (repoMeta.private) {
        throw new GitHubFetchError(
            'Private GitHub repositories are not supported. Please make the repository public.',
            'GITHUB_UNAVAILABLE',
            400
        );
    }

    const defaultBranch = repoMeta.default_branch || 'main';

    // Best-effort README fetch
    let readmeText = '';
    try {
        const readmeJson = await fetchGitHubJson(`${GITHUB_API_BASE}/repos/${owner}/${repo}/readme`, fetchImpl);
        if (readmeJson?.content && readmeJson.encoding === 'base64') {
            readmeText = Buffer.from(readmeJson.content, 'base64').toString('utf8').slice(0, 20000);
        }
    } catch (err) {
        if (err.code === 'GITHUB_RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
            throw err;
        }
        // Missing README is allowed; AI will evaluate accordingly
    }

    // Fetch repository file tree
    let treeEntries = [];
    let treeTruncated = false;
    try {
        const treeJson = await fetchGitHubJson(
            `${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
            fetchImpl
        );
        treeEntries = Array.isArray(treeJson?.tree) ? treeJson.tree : [];
        treeTruncated = Boolean(treeJson?.truncated);
    } catch (err) {
        if (err.code === 'GITHUB_RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
            throw err;
        }
        // Empty repo has no git tree
    }

    const blobs = treeEntries.filter((entry) => entry.type === 'blob' && entry.path);
    const eligibleBlobs = blobs.filter((entry) => !shouldIgnorePath(entry.path));
    const skippedCount = blobs.length - eligibleBlobs.length;

    const folderStructure = eligibleBlobs
        .slice(0, MAX_TREE_PATHS)
        .map((entry) => entry.path);

    const rankedCandidates = [...eligibleBlobs]
        .filter((entry) => (entry.size || 0) > 0 && (entry.size || 0) <= MAX_SINGLE_FILE_BYTES)
        .sort((a, b) => scoreFileImportance(b.path) - scoreFileImportance(a.path))
        .slice(0, MAX_FILES_TO_FETCH);

    const analyzedFiles = [];
    const fileContents = [];
    let totalChars = 0;
    let contentTruncated = treeTruncated || eligibleBlobs.length > MAX_TREE_PATHS;

    for (const entry of rankedCandidates) {
        if (totalChars >= MAX_TOTAL_SOURCE_CHARS) {
            contentTruncated = true;
            break;
        }

        try {
            const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
            const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(defaultBranch)}/${encodedPath}`;
            let decoded = await fetchRawPublicFile(rawUrl, fetchImpl);

            if (decoded === null) {
                const contentJson = await fetchGitHubJson(
                    `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(defaultBranch)}`,
                    fetchImpl
                );
                if (!contentJson?.content || contentJson.encoding !== 'base64') continue;
                decoded = Buffer.from(contentJson.content, 'base64').toString('utf8');
            }
            // Skip apparent binary text containing null bytes
            if (decoded.includes('\u0000')) continue;

            const remainingBudget = MAX_TOTAL_SOURCE_CHARS - totalChars;
            const clipped = decoded.slice(0, Math.min(remainingBudget, 12000));
            if (clipped.length < decoded.length) {
                contentTruncated = true;
            }

            totalChars += clipped.length;
            analyzedFiles.push(entry.path);
            fileContents.push({
                path: entry.path,
                content: clipped
            });
        } catch (err) {
            if (err.code === 'GITHUB_RATE_LIMITED' || err.code === 'NETWORK_ERROR') {
                throw err;
            }
            // Skip individual unreadable file
        }
    }

    return {
        canonicalUrl,
        repoFullName: repoMeta.full_name || `${owner}/${repo}`,
        defaultBranch,
        description: repoMeta.description || '',
        primaryLanguage: repoMeta.language || '',
        stars: Number(repoMeta.stargazers_count || 0),
        topics: Array.isArray(repoMeta.topics) ? repoMeta.topics : [],
        readmeText,
        folderStructure,
        fileContents,
        analyzedFiles,
        skippedCount,
        truncated: contentTruncated,
        fetchedAt: new Date()
    };
};

module.exports = {
    fetchPublicRepositoryContext,
    GitHubFetchError,
    shouldIgnorePath,
    scoreFileImportance
};
