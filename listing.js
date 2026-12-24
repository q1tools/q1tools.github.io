// Shared by the directory listing pages: loads a folder's contents from the GitHub API.
// It asks for the git tree because GitHub's simpler "contents" address stops at 1,000 files.
//
// Visitors get 60 API requests an hour per IP address, so each listing is kept for the
// browser session. A saved copy is reused for 10 minutes, and as a fallback after that
// if GitHub can't be reached or the limit is hit.
const LISTING_MAX_AGE = 10 * 60 * 1000;

function readSavedListing(key) {
    try {
        const saved = JSON.parse(sessionStorage.getItem(key));
        return saved && Array.isArray(saved.files) ? saved : null;
    } catch (error) {
        return null;
    }
}

async function fetchListing(user, repo, path) {
    const key = `listing2:${user}/${repo}/${path}`;
    const saved = readSavedListing(key);
    const age = saved ? Date.now() - saved.time : Infinity;
    if (age >= 0 && age < LISTING_MAX_AGE) return saved.files;

    try {
        const response = await fetch(`https://api.github.com/repos/${user}/${repo}/git/trees/main:${encodeURIComponent(path)}`);
        if (!response.ok) {
            const limited = response.status === 429 ||
                (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0');
            const error = new Error(`GitHub API returned ${response.status}`);
            if (limited) error.resetTime = Number(response.headers.get('x-ratelimit-reset')) * 1000;
            error.limited = limited;
            throw error;
        }

        const files = (await response.json()).tree.map(({ path: name, type, size }) =>
            ({ name, type: type === 'tree' ? 'dir' : 'file', size: size || 0 }));
        try {
            sessionStorage.setItem(key, JSON.stringify({ time: Date.now(), files }));
        } catch (error) {
            // Storage is full or blocked; the listing still works without it
        }
        return files;
    } catch (error) {
        if (saved) return saved.files;
        throw error;
    }
}

function showListingError(error, user, repo, path) {
    console.error('Error fetching directory contents:', error);

    let message = 'Unable to load this file list. Please try again later, or ';
    if (error.limited) {
        const minutes = Math.ceil((error.resetTime - Date.now()) / 60000);
        const wait = minutes > 0 ? `in about ${minutes} minute${minutes === 1 ? '' : 's'}` : 'later';
        message = `GitHub's hourly request limit was reached. Please try again ${wait}, or `;
    }

    const cell = document.createElement('td');
    cell.colSpan = 2;
    const link = document.createElement('a');
    link.href = `https://github.com/${user}/${repo}/tree/main/${path}`;
    link.textContent = 'browse this folder on GitHub';
    cell.append(message, link, '.');

    const row = document.createElement('tr');
    row.appendChild(cell);
    document.getElementById('fileList').replaceChildren(row);
}
