const RESERVED_PATHS = new Set([
    'about',
    'account',
    'apps',
    'blog',
    'collections',
    'contact',
    'customer-stories',
    'enterprise',
    'events',
    'explore',
    'features',
    'gist',
    'gists',
    'issues',
    'login',
    'logout',
    'marketplace',
    'new',
    'notifications',
    'organizations',
    'orgs',
    'pricing',
    'pulls',
    'search',
    'security',
    'settings',
    'signup',
    'sponsors',
    'topics',
    'trending',
    'users'
]);

const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const REPO_REGEX = /^[a-zA-Z0-9._-]+$/;

/**
 * Validate and normalize a public GitHub repository URL.
 * Rejects non-GitHub hosts, credentials, query strings, fragments, and non-repo paths.
 */
const validateGitHubRepoUrl = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return { valid: false, error: 'GitHub repository URL is required.' };
    }

    const trimmed = rawUrl.trim();
    if (!trimmed) {
        return { valid: false, error: 'GitHub repository URL is required.' };
    }

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { valid: false, error: 'Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo).' };
    }

    if (parsed.protocol !== 'https:') {
        return { valid: false, error: 'GitHub repository URL must use https://.' };
    }

    if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
        return { valid: false, error: 'Only github.com repository URLs are supported.' };
    }

    if (parsed.username || parsed.password || parsed.port) {
        return { valid: false, error: 'GitHub URL must not contain credentials or custom ports.' };
    }

    if (parsed.search || parsed.hash) {
        return { valid: false, error: 'GitHub repository URL must not include query parameters or fragments.' };
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length !== 2) {
        return {
            valid: false,
            error: 'GitHub URL must point directly to a repository (https://github.com/owner/repository).'
        };
    }

    const owner = segments[0];
    const repo = segments[1].replace(/\.git$/i, '');

    if (RESERVED_PATHS.has(owner.toLowerCase())) {
        return { valid: false, error: 'Invalid GitHub repository owner.' };
    }

    if (!OWNER_REGEX.test(owner)) {
        return { valid: false, error: 'Invalid GitHub username/organization format.' };
    }

    if (!repo || repo === '.' || repo === '..' || !REPO_REGEX.test(repo)) {
        return { valid: false, error: 'Invalid GitHub repository name.' };
    }

    return {
        valid: true,
        owner,
        repo,
        canonicalUrl: `https://github.com/${owner}/${repo}`
    };
};

module.exports = {
    validateGitHubRepoUrl
};
